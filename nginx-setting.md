# Nginx / OpenResty Configuration Guide

This guide explains how to configure Nginx request mirroring and use OpenResty Lua with a Redis blacklist to block requests before they reach WebGuard.

> Adjust the example addresses, ports, and Redis settings for your environment.

## Prerequisites

- The WebGuard service is reachable over HTTP. This guide uses `http://127.0.0.1:3000/event`.
- Nginx/OpenResty has the `ngx_http_mirror_module` and the Lua module enabled.
- `lua-resty-redis` is installed. If it is not installed, follow the installation instructions in the [lua-resty-redis repository](https://github.com/openresty/lua-resty-redis).
- Redis blacklist keys use the format `blacklist:<IP>`.

If requests pass through Cloudflare, use `CF-Connecting-IP` as the client IP only when you have confirmed that requests are coming from a trusted Cloudflare network.

## 1. Configure Redis environment variables

Allow the required environment variables to be passed to Nginx workers in the `main` context of the Nginx configuration:

```nginx
env REDIS_HOST;
env REDIS_PORT;
env REDIS_USERNAME;
env REDIS_PASSWORD;
```

Set these variables through systemd, container environment settings, or another secure deployment mechanism.

| Variable | Default | Description |
| --- | --- | --- |
| `REDIS_HOST` | `127.0.0.1` | Redis hostname or IP address |
| `REDIS_PORT` | `6379` | Redis port |
| `REDIS_USERNAME` | `default` | Redis ACL username |
| `REDIS_PASSWORD` | None | Redis password; required |

## 2. Configure the local Nginx IP cache

Add a shared memory zone inside the `http {}` block in `nginx.conf`. It caches temporary allow or block decisions for client IPs:

```nginx
http {
    lua_shared_dict ip_status_cache 50m;

    # Other http configuration
}
```

If your configuration already has an `http {}` block, add only the `lua_shared_dict` directive. Do not create a duplicate `http` block.

## 3. Mirror HTTP requests to WebGuard

Enable request mirroring inside the `server {}` block for the site whose requests you want to collect. Place `location = /access_logs` in the same `server {}` block:

```nginx
server {
    listen 80;
    server_name example.com;

    # Mirror requests from this server to the internal location below
    mirror /access_logs;
    mirror_request_body on;

    location = /access_logs {
        internal;

        # Adjust this to match the WebGuard listen address
        proxy_pass http://127.0.0.1:3000/event;
        proxy_method POST;
        proxy_pass_request_body on;
        proxy_set_header Content-Length $content_length;

        # Request correlation and client information for WebGuard
        proxy_set_header X-Mirror-Request 1;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Request-Id $request_id;

        # Original request information
        proxy_set_header X-Original-Method $request_method;
        proxy_set_header X-Original-URI $request_uri;
        proxy_set_header X-Original-Host $host;
        proxy_set_header X-Original-IP $remote_addr;
        proxy_set_header X-Original-User-Agent $http_user_agent;
        proxy_set_header X-Original-Referer $http_referer;
        proxy_set_header X-Original-Language $http_accept_language;
        proxy_set_header X-Connection-Requests $connection_requests;
    }

    # Other site locations
}
```

Nginx generates `$request_id` and forwards it to WebGuard in `X-Request-Id`. The `internal` directive prevents external clients from accessing the mirror endpoint directly.

To mirror only selected requests, put `mirror` and `mirror_request_body` in the relevant `location {}` block instead of applying them to the entire `server {}`.

## 4. Block requests using a Redis blacklist

Place the following `access_by_lua_block` in the `server {}` or `location {}` block where blacklist checks should run. It first checks the Nginx worker shared-memory cache, then queries Redis on a cache miss.

```nginx
access_by_lua_block {
    -- Prefer the client IP provided by Cloudflare. Otherwise, use the TCP peer address.
    local ip = ngx.var.http_cf_connecting_ip
    if not ip or ip == "" then
        ip = ngx.var.remote_addr
    end

    -- L1: Nginx worker shared-memory cache.
    local cache = ngx.shared.ip_status_cache
    if cache then
        local cached_status = cache:get(ip)
        if cached_status == 1 then
            return ngx.exit(ngx.HTTP_FORBIDDEN)
        elseif cached_status == 0 then
            return
        end
    end

    -- Load the OpenResty Redis client.
    local redis_ok, redis = pcall(require, "resty.redis")
    if not redis_ok then
        ngx.log(ngx.ERR, "[WebGuard] Redis module unavailable: ", redis)
        return
    end

    local red = redis:new()
    red:set_timeout(200)

    -- Connect to the local Redis instance by default; override with environment variables if needed.
    local redis_host = os.getenv("REDIS_HOST") or "127.0.0.1"
    local redis_port = tonumber(os.getenv("REDIS_PORT")) or 6379
    local ok, conn_err = red:connect(redis_host, redis_port)
    if not ok then
        ngx.log(ngx.ERR, "[Blacklist Fail-Open] Redis connection failed: ", tostring(conn_err))
        return
    end

    -- Authenticate only on new connections. Pooled connections have already been authenticated.
    local reused_times, reused_err = red:get_reused_times()
    if reused_times == nil then
        ngx.log(ngx.ERR, "[Blacklist Fail-Open] Redis reuse check failed: ", tostring(reused_err))
        red:close()
        return
    end

    if reused_times == 0 then
        local redis_username = os.getenv("REDIS_USERNAME") or "default"
        local redis_password = os.getenv("REDIS_PASSWORD")
        if not redis_password or redis_password == "" then
            ngx.log(ngx.ERR, "[Blacklist Fail-Open] REDIS_PASSWORD is not configured")
            red:close()
            return
        end

        local auth_ok, auth_err = red:auth(redis_username, redis_password)
        if not auth_ok then
            ngx.log(ngx.ERR, "[Blacklist Fail-Open] Redis authentication failed: ", tostring(auth_err))
            red:close()
            return
        end
    end

    -- Query blacklist:<IP>.
    local key = "blacklist:" .. ip
    local result, get_err = red:get(key)
    if get_err then
        ngx.log(ngx.ERR, "[Blacklist Fail-Open] Redis GET failed: ", tostring(get_err))
        red:close()
        return
    end

    -- Return the connection to the pool as soon as the query is complete.
    local keepalive_ok, keepalive_err = red:set_keepalive(60000, 100)
    if not keepalive_ok then
        ngx.log(ngx.WARN, "[WebGuard] Redis keepalive failed: ", tostring(keepalive_err))
        red:close()
    end

    if result and result ~= ngx.null then
        -- Blacklist hit: cache the block decision locally for 5 minutes.
        if cache then
            cache:set(ip, 1, 300)
        end
        return ngx.exit(ngx.HTTP_FORBIDDEN)
    end

    -- No blacklist entry: cache the allow decision locally for 30 seconds.
    if cache then
        cache:set(ip, 0, 30)
    end
}
```

### Blocking and failure behavior

- Redis blacklist hit: return HTTP `403` and cache the block decision locally for 300 seconds.
- Redis blacklist miss: cache the allow decision locally for 30 seconds.
- Redis connection, authentication, or query failure: write an Nginx error log entry and continue processing the request using the fail-open policy.
- Redis operation timeout: 200 milliseconds.

> Use `CF-Connecting-IP` only when requests come through a trusted Cloudflare proxy. If clients can connect directly to Nginx, they may spoof this header. Choose the client IP source according to your network boundary.

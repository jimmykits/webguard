# WebService

[English](./README.md) | [简体中文](./README.zh.md)

当前web服务只负责采集、处理 HTTP 请求数据。

## 技术栈

- Node.js
- Fastify
- Kafka
- Nginx

## 基于框架Fastify 

运行 `start` 和 `dev` 脚本时会启用 [app.js](./app.js) 中的 Fastify/Pino 日志配置。请求日志以单行形式输出，包含毫秒精度的本地时间、日志级别、进程 ID、主机名、请求 ID、连接远端地址、请求方法和 URL。若请求携带合法的 `X-Request-Id`（例如由 Nginx 生成），服务会沿用该 ID；否则生成随机 ID。

所有 HTTP 响应都会通过 `X-Request-Id` 返回对应的请求 ID。
`X-WebGuard-Error` 在成功或重定向响应时为 `none`，错误响应时为 HTTP 状态码。
`X-WebGuard-Score` 根据状态码返回 0–10 分；未配置的状态码默认 0 分。
`X-WebGuard-Risk` 用于返回请求处理逻辑提供的风险信息。

## Kafka 请求数据

已完成的 HTTP 请求信息会发送到 Kafka topic。topic 由 `KAFKA_REQUEST_TOPIC` 指定，默认值为 `webguard-requests`。每条消息包含时间、请求 ID、HTTP 状态码、响应耗时、风险分数、请求头及解析后的 query 和 body。

Authorization、Cookie、密码、secret、token、session 和 API key 等常见凭据字段会递归脱敏，如不需要脱敏则禁用对应字段即可。
请在 Kafka 集群中预先创建 topic，或将 `KAFKA_REQUEST_TOPIC` 设置为已有 topic；只应将这些数据发送到可信的 Kafka 集群。

请求体会根据媒体类型解析：

- JSON 和 `+json` 类型解析为 JSON 数据。
- `application/x-www-form-urlencoded` 解析为表单字段。
- 文本和 XML 按 UTF-8 解码。
- 其他类型以 Base64 形式保留，并附带媒体类型，供后续分析。



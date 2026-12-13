'use strict'

const { randomBytes } = require('node:crypto')
const path = require('node:path')
const AutoLoad = require('@fastify/autoload')
const proxyaddr = require('@fastify/proxy-addr')
const { errorHandlerPlugin, notFoundHandlerPlugin } = require('./plugins/error');

// Trust only explicitly configured proxies when resolving the client address.
const trustedProxyIps = (process.env.TRUST_PROXY_IPS || '').split(',').map((ip) => ip.trim()).filter(Boolean)
const trustProxy = trustedProxyIps.length ? proxyaddr.compile(trustedProxyIps) : () => false
const requestIdPattern = /^[A-Za-z0-9._-]{1,128}$/

function genReqId(request) {
	// Reuse a valid incoming request ID; generate one if it is missing or invalid.
	const nginxRequestId = request.headers['x-request-id']
	if (typeof nginxRequestId === 'string' && requestIdPattern.test(nginxRequestId)) {
		return nginxRequestId
	}

	return randomBytes(12).toString('base64url')
}

const options = {
	genReqId,
	// Add proxy-aware client address and request details to each request logger.
	childLoggerFactory: (logger, bindings, childOptions, request) => logger.child({
		...bindings,
		remoteAddress: proxyaddr(request, trustProxy),
		method: request.method,
		url: request.url
	}, childOptions),
	trustProxy: trustedProxyIps.length ? trustedProxyIps : false,
	logger: {
		level: 'info',
		transport: {
			target: 'pino-pretty',
			options: {
				// Keep request logs on one line and include millisecond timestamps.
				colorize: false,
				singleLine: true,
				translateTime: 'SYS:yyyy-mm-dd HH:MM:ss,l',
				messageFormat: '{pid} {hostname}{if reqId} {reqId} [{remoteAddress} {method} {url}]{end} {msg}',
				ignore: 'hostname,pid,reqId,remoteAddress,method,url,req,res'
			}
		}
	}
}

module.exports = async function (fastify, opts) {
	// Register error handlers before routes so application errors share a response format.
	fastify.register(errorHandlerPlugin);
	fastify.register(notFoundHandlerPlugin);

	// Load shared plugins first so their decorators and lifecycle hooks are available to routes.
	fastify.register(AutoLoad, {
		dir: path.join(__dirname, 'plugins'),
		options: Object.assign({}, opts)
	})

	// Register the application's route modules.
	fastify.register(AutoLoad, {
		dir: path.join(__dirname, 'routes'),
		options: Object.assign({}, opts)
	})
}

module.exports.options = options

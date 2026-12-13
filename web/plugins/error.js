'use strict';

const { STATUS_CODES } = require('node:http');
const fp = require('fastify-plugin');

function getStatusCode(error) {
    // Treat missing or invalid error status codes as internal server errors.
    return Number.isInteger(error.statusCode) && error.statusCode >= 400 && error.statusCode < 600
        ? error.statusCode
        : 500;
}

function sendError(reply, statusCode, message, requestId) {
    // Keep the error response shape consistent and include the request ID for correlation.
    return reply.status(statusCode).send({
        code: statusCode,
        message,
        requestId
    });
}

const errorHandlerPlugin = fp(async function errorHandlerPlugin(app) {
    app.setErrorHandler((error, request, reply) => {
        const statusCode = getStatusCode(error);
        console.log(`Error occurred for request ${request.id}:`, error);
        // Avoid exposing internal error details in server-error responses.
        const message = statusCode >= 500
            ? 'Internal Server Error'
            : error.message || STATUS_CODES[statusCode] || 'Request failed';
        const log = statusCode >= 500 ? request.log.error : request.log.warn;

        log.call(request.log, { err: error, requestId: request.id }, 'Request failed');

        return sendError(reply, statusCode, message, request.id);
    });
});

const notFoundHandlerPlugin = fp(async function notFoundHandlerPlugin(app) {
    app.setNotFoundHandler((request, reply) => {
        // Use the same response shape for unmatched routes.
        return sendError(reply, 404, 'not found', request.id);
    });
});

module.exports = {
    errorHandlerPlugin,
    notFoundHandlerPlugin
};

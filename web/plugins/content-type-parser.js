'use strict'

const querystring = require('node:querystring')
const fp = require('fastify-plugin')

function parseJson(body, done) {
    try {
        done(null, JSON.parse(body.toString('utf8')))
    } catch (error) {
        // Malformed JSON is a client error, not an internal server error.
        error.statusCode = 400
        done(error)
    }
}

const contentTypeParserPlugin = fp(async function contentTypeParserPlugin(fastify) {
    // Buffer parsing lets unsupported media types pass through without a 415 response.
    fastify.addContentTypeParser('*', { parseAs: 'buffer' }, (request, body, done) => {
        const contentType = (request.headers['content-type'] || '')
            .split(';', 1)[0]
            .trim()
            .toLowerCase()

        if (body.length === 0) {
            done(null, null)
            return
        }

        if (contentType === 'application/x-www-form-urlencoded') {
            done(null, querystring.parse(body.toString('utf8')))
            return
        }

        if (contentType === 'application/json' || contentType.endsWith('+json')) {
            parseJson(body, done)
            return
        }

        if (contentType.startsWith('text/') || contentType === 'application/xml' || contentType.endsWith('+xml')) {
            done(null, body.toString('utf8'))
            return
        }

        // Keep unknown payloads intact for downstream inspection.
        done(null, {
            contentType: contentType || 'application/octet-stream',
            encoding: 'base64',
            data: body.toString('base64')
        })
    })
})

module.exports = contentTypeParserPlugin

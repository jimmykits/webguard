'use strict'

module.exports = async function (fastify, opts) {
    fastify.post('/event', async function (request, reply) {
        return 'success';
    })

    fastify.post('/access-log', async function (request, reply) {
        return 'success';
    })
}

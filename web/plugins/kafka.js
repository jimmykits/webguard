const { Kafka, Partitioners } = require('kafkajs');
const fp = require('fastify-plugin');

const REDACTED = '[REDACTED]';
const MAX_RESPONSE_BODY_BYTES = 64 * 1024;
// Match common credential names in request and response data.
const sensitiveFieldPattern = /authorization|cookie|password|passwd|secret|token|api[-_]?key|credential|private[-_]?key|session|jwt/i;

function redactSensitiveFields(value) {
    if (Array.isArray(value)) {
        return value.map(redactSensitiveFields);
    }

    if (typeof value === 'string') {
        return value.replace(
            /([?&](?:authorization|cookie|password|passwd|secret|token|api[-_]?key|credential|private[-_]?key)=)[^&#]*/gi,
            `$1${REDACTED}`
        );
    }

    if (value !== null && typeof value === 'object') {
        return Object.fromEntries(Object.entries(value).map(([key, fieldValue]) => [
            key,
            sensitiveFieldPattern.test(key) ? REDACTED : redactSensitiveFields(fieldValue)
        ]));
    }

    return value;
}

function captureResponseBody(reply, payload) {
    if (payload === null || payload === undefined || payload === '') {
        return null;
    }

    if (typeof payload !== 'string' && !Buffer.isBuffer(payload)) {
        return { omitted: true, reason: 'stream_or_unsupported_payload' };
    }

    const body = Buffer.isBuffer(payload) ? payload : Buffer.from(payload);
    // Keep response capture bounded and limited to JSON to avoid storing arbitrary payloads.
    if (body.length > MAX_RESPONSE_BODY_BYTES) {
        return { omitted: true, reason: 'too_large', bytes: body.length };
    }

    const contentTypeHeader = reply.getHeader('content-type');
    const contentType = String(contentTypeHeader || '').split(';', 1)[0].trim().toLowerCase();

    if (contentType !== 'application/json' && !contentType.endsWith('+json')) {
        return { omitted: true, reason: 'non_json', contentType };
    }

    try {
        return redactSensitiveFields(JSON.parse(body.toString('utf8')));
    } catch {
        return { omitted: true, reason: 'invalid_json', contentType };
    }
}

function getRiskScore(reply) {
    const rawScore = reply.getHeader('x-webguard-score') ?? reply.getHeader('x-webguard-risk');
    if (rawScore === undefined) return null;

    const score = Number(rawScore);
    return Number.isFinite(score) ? score : null;
}

function createRequestRecord(request, reply) {
    const query = redactSensitiveFields(request.query);
    const body = redactSensitiveFields(request.body);
    // Nginx mirror headers carry the original request details; otherwise use Fastify's values.
    const originalUri = request.headers['x-original-uri'];
    const originalMethod = request.headers['x-original-method'];
    const originalIp = request.headers['x-original-ip'];

    return {
        requestId: request.id,
        method: typeof originalMethod === 'string' ? originalMethod : request.method,
        url: redactSensitiveFields(typeof originalUri === 'string' ? originalUri : request.url),
        statusCode: reply.statusCode,
        riskScore: getRiskScore(reply),
        clientIp: typeof originalIp === 'string' ? originalIp : request.ip,
        responseTimeMs: reply.elapsedTime,
        mirror: request.headers['x-mirror-request'],
        time: new Date().toISOString(),
        headers: redactSensitiveFields(request.headers),
        query: query === undefined || query === null ? {} : query,
        body: body === undefined ? null : body,
        response: {
            headers: redactSensitiveFields(reply.getHeaders()),
            body: request.webguardResponseBody ?? null
        }
    };
}

function addRequestKafkaHook(app, producer, topic) {
    // Capture the response before it is sent, then publish the full record when the request completes.
    app.addHook('onSend', async (request, reply, payload) => {
        request.webguardResponseBody = captureResponseBody(reply, payload);
        return payload;
    });

    app.addHook('onResponse', async (request, reply) => {
        const record = createRequestRecord(request, reply);

        try {
            await producer.send({
                topic,
                messages: [{
                    key: request.id,
                    value: JSON.stringify(record)
                }]
            });
        } catch (error) {
            request.log.error({
                err: error,
                requestId: request.id,
                topic
            }, 'Failed to publish request information to Kafka');
        }
    });
}

const kafkaPlugin = fp(async function kafkaPlugin(app) {
    const kafka = new Kafka({
        clientId: process.env.KAFKA_CLIENT_ID || 'webguard',
        brokers: process.env.KAFKA_BROKERS.split(',')
    });

    const producer = kafka.producer({
        createPartitioner: Partitioners.LegacyPartitioner
    });

    await producer.connect();

    // Expose the producer to routes that need to publish explicit business events.
    app.decorate('kafka', {
        producer
    });

    addRequestKafkaHook(
        app,
        producer,
        process.env.KAFKA_REQUEST_TOPIC || 'webguard-requests'
    );

    app.addHook('onClose', async () => {
        await producer.disconnect();
    });
}, { name: 'kafka' });

module.exports = kafkaPlugin;
// Export the hook registrar so tests can verify publishing without connecting to Kafka.
module.exports.addRequestKafkaHook = addRequestKafkaHook;

# WebGuard

**A Lightweight Real-time Web Traffic Analysis and Anomaly Detection System**

WebGuard is a lightweight system for real-time web traffic collection, behavioral anomaly detection, risk scoring, and automated access control.

It treats each HTTP request as an event and uses Kafka to build a real-time event processing pipeline. A Node.js-based Risk Worker performs event normalization, feature extraction, behavioral detection, and risk scoring. Redis stores real-time risk states, counters, blacklists, and whitelists, while OpenResty makes low-latency access control decisions at the request entry point.

The architecture separates traffic collection, risk analysis, and access control, allowing downstream processing capabilities to be extended without changing the core pipeline.

## Architecture

```text
                         Internet
                            |
                            v
                    +---------------+
                    |   OpenResty   |
                    |   Nginx + Lua |
                    +-------+-------+
                            |
                      HTTP Request
                            |
                            v
                    +---------------+
                    | Web Application|
                    |    Fastify    |
                    +-------+-------+
                            |
                            v
                       Access Log
                            |
                            v
                    +---------------+
                    |     Kafka     |
                    |  web.request  |
                    +-------+-------+
                            |
                            v
                    +---------------+
                    |  Risk Worker  |
                    |    Node.js    |
                    +-------+-------+
                            |
              +-------------+-------------+
              |             |             |
              v             v             v
         Feature        Detection      Scoring
        Extraction      Engine         Engine
              |             |             |
              +-------------+-------------+
                            |
                            v
                    +---------------+
                    |     Redis     |
                    +-------+-------+
                            |
              +-------------+-------------+
              |             |             |
              v             v             v
          Counters      Risk State    Access Lists
                            |
                            v
                       OpenResty
                            |
                      +-----+-----+
                      |           |
                      v           v
                    Allow       Block
```

## Core Components

| Component | Technology | Responsibility |
|---|---|---|
| Traffic Collection | OpenResty / Nginx / Lua | Request interception and traffic metadata collection |
| Web Application | Fastify / Node.js | HTTP application and request processing |
| Event Streaming | Apache Kafka | Asynchronous request event delivery |
| Risk Analysis | Node.js | Event normalization, feature extraction, anomaly detection, and risk scoring |
| State Storage | Redis | Real-time counters, risk states, blacklists, and whitelists |
| Access Control | OpenResty / Lua | Dynamic request filtering and access decisions |

## Processing Pipeline

### 1. Traffic Collection

HTTP requests are processed through OpenResty and the web application.

Relevant request and response metadata is collected and converted into structured events.

The collection layer supports:

- Client IP address
- HTTP method and request path
- Response status code
- Request processing time
- Upstream response time
- User-Agent
- Request timestamp

Sensitive information is sanitized before being transmitted to Kafka.

### 2. Event Streaming

Apache Kafka acts as the event transport layer between traffic collection and risk analysis.

Request events are published to the `web.request` topic and consumed asynchronously by the Risk Worker.

This design decouples traffic collection from downstream processing and provides a foundation for additional consumers.

### 3. Real-time Risk Analysis

The Node.js Risk Worker processes incoming events through several stages:

- **Event Normalization:** Converts incoming events into a consistent data structure.
- **Feature Extraction:** Extracts behavioral features from request events.
- **Behavior Detection:** Identifies suspicious traffic patterns using rule-based detection.
- **Risk Scoring:** Calculates risk scores based on detected behaviors.
- **State Updates:** Updates real-time risk information in Redis.

Example detection scenarios include:

- Excessive request frequency from a single IP.
- Unusual HTTP status code distributions.
- Repeated access to sensitive paths.
- Abnormal request behavior within a defined time window.

### 4. Redis Risk State Management

Redis stores frequently accessed information required by the detection and access control layers.

Primary data categories include:

- Request counters
- IP risk scores
- IP behavioral states
- Blacklist entries
- Whitelist entries

Redis allows OpenResty to retrieve access control information without synchronously waiting for the Risk Worker.

### 5. Dynamic Access Control

OpenResty uses Redis-backed risk information to make access decisions at the request entry point.

Depending on the configured access control rules, incoming requests are either:

- **Allow:** Forwarded to the web application.
- **Block:** Rejected before reaching the application.

This approach keeps risk analysis asynchronous while maintaining a low-latency access control path.

## Project Structure

```text
WebGuard/
├── web/                  # Fastify web application
│   └── README.md         # Web application documentation
│
├── examples/             # Example detection and calculation scripts
│
├── nginx-setting.md      # Nginx / OpenResty configuration guide
│
└── README.md             # Project documentation
```

## Technology Stack

- **Runtime:** Node.js
- **Web Framework:** Fastify
- **Traffic Processing:** OpenResty, Nginx, Lua
- **Message Streaming:** Apache Kafka
- **In-memory Data Store:** Redis

## Design Principles

- **Asynchronous Processing:** Separate request handling from risk analysis through Kafka.
- **Low-latency Access Control:** Use Redis-backed decisions at the OpenResty layer.
- **Modular Architecture:** Keep event collection, analysis, and access control independent.
- **Extensibility:** Allow additional Kafka consumers and downstream processing logic to be introduced without redesigning the core pipeline.
- **Data Privacy:** Sanitize sensitive request information before event transmission.

## Getting Started

The project consists of several independently configured components.

Before running WebGuard, prepare the following dependencies:

- Node.js
- Apache Kafka
- Redis
- OpenResty

For component-specific setup and configuration, refer to:

- [`web/README.md`](web/README.md) — Fastify application setup and usage.
- [`nginx-setting.md`](nginx-setting.md) — Nginx / OpenResty configuration.
- [`examples/`](examples/) — Example detection and calculation scripts.

Detailed installation and deployment instructions will be expanded alongside the implementation.

## Scope and Limitations

WebGuard currently focuses on rule-based behavioral anomaly detection and real-time access control.

This project is intended as a foundational architecture rather than a complete solution.

Detection rules, risk scoring strategies, Redis data structures, and access control policies can be adapted to different application scenarios.

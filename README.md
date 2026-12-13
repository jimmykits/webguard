# WebGuard

**A Lightweight Real-time Web Traffic Analysis and Anomaly Detection System**

WebGuard is a lightweight system for real-time web traffic collection, behavioral anomaly detection, risk scoring, and automated access control.

It treats each HTTP request as an event and uses Kafka to build a real-time event processing pipeline. A Node.js-based Risk Worker performs event normalization, feature extraction, behavioral detection, and risk scoring. Redis stores real-time risk states, counters, blacklists, and whitelists, while OpenResty makes low-latency access control decisions at the request entry point.

The architecture separates traffic collection, risk analysis, and access control, allowing downstream processing capabilities to be extended without changing the core pipeline.

## Architecture

WebGuard uses a decoupled architecture to separate HTTP request handling from traffic collection and analysis.

OpenResty handles incoming requests and performs access control, while Nginx Mirror asynchronously forwards request data to the WebGuard collection service. The collected events are sanitized and published to Kafka for downstream processing.

```mermaid

flowchart TB

    Client(["Internet / Client"])
    Entry["OpenResty / Nginx<br/>HTTP Request Entry"]
    Access["Access Control / Lua"]
    Decision{"Allow / Block"}

    Client --> Entry
    Entry --> Access
    Access --> Decision

    subgraph Business["Business Application"]
        direction TB
        Web["Web Application / Fastify"]
        Response(["HTTP Response"])
        Web --> Response
    end

    Decision -->|Allow| Web
    Decision -->|Block| Blocked(["HTTP 403"])

    subgraph Collection["WebGuard Traffic Collection"]
        direction TB
        Mirror["Nginx Mirror"]
        Collector["Fastify Collector"]
        Normalize["Event Normalization"]
        Redaction["Sensitive Data Redaction"]
        Mirror --> Collector --> Normalize --> Redaction
    end

    Entry -.->|Mirror Request| Mirror

    Kafka[("Kafka / webguard-requests")]
    Redaction --> Kafka

    subgraph Analysis["Asynchronous Risk Analysis"]
        direction TB
        Worker["Risk Worker / Node.js"]

        subgraph Modules["Risk Processing Modules"]
            direction TB
            Features["Feature Extraction"]
            Detection["Behavior Detection"]
            Scoring["Risk Scoring"]
            Features --> Detection --> Scoring
        end

        Worker --> Features
    end

    Kafka -.->|Async Consumption| Worker

    subgraph Redis["Redis / Risk State Management"]
        direction LR
        Counters[("Counters")]
        RiskState[("Risk State")]
        AccessLists[("Blacklist / Whitelist")]
    end

    Scoring --> Counters
    Counters --> RiskState
    RiskState --> AccessLists

    AccessLists -.->|Risk State Lookup| Access

    classDef implemented fill:#dcfce7,stroke:#16a34a,color:#166534
    classDef planned fill:#fef3c7,stroke:#d97706,color:#92400e
    classDef storage fill:#dbeafe,stroke:#2563eb,color:#1e40af

    class Client,Entry,Access,Decision,Web,Response,Mirror,Collector,Normalize,Redaction,Blocked implemented
    class Worker,Features,Detection,Scoring planned
    class Kafka,Counters,RiskState,AccessLists storage

```

**Data Flow:**

1. **Request Entry:** OpenResty receives incoming HTTP requests and performs access control checks.
2. **Access Control:** OpenResty checks its local shared-memory cache first, then queries Redis for blacklist information when necessary.
3. **Request Forwarding:** Allowed requests are forwarded to the upstream web application. Blocked requests are rejected with HTTP 403.
4. **Traffic Mirroring:** Nginx Mirror asynchronously forwards request data to the WebGuard collection service without changing the original application response.
5. **Event Collection:** Fastify collects request and response metadata, normalizes the event structure, and sanitizes sensitive information.
6. **Event Streaming:** Processed events are published to the `webguard-requests` Kafka topic.
7. **Risk Analysis (Planned):** A downstream Risk Worker can consume Kafka events, extract behavioral features, detect anomalies, and calculate risk scores.
8. **Risk State Updates (Planned):** Analysis results can be written to Redis and used by OpenResty for subsequent access control decisions.

**Architecture Notes:**

- Solid connections represent the currently implemented request collection and access control paths.
- Dashed connections represent planned downstream risk analysis and automated risk state updates.
- The collection and analysis layers are decoupled through Kafka, allowing additional consumers to be introduced independently.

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

## System architecture

```mermaid
flowchart LR
subgraph clients["Clients"]
ui["React workspace"]
end
subgraph services["Services"]
api["Spring Boot API"]
engine["JDBC analyzer"]
editor["Sandbox editor"]
end
subgraph data["Data"]
app[("Report store")]
target[("Connected database")]
sandbox[("Sandbox database")]
end
ui -->|"REST"| api
api --> engine
api --> editor
api -->|"History"| app
engine -->|"Read only"| target
engine -->|"Read only"| sandbox
editor -->|"Isolated writes"| sandbox
```

## Workspace journey

```mermaid
flowchart LR
home["Dashboard"] --> mode{"Workspace mode"}
mode -->|"Connected"| test["Test read-only role"]
mode -->|"Sandbox"| seed["Build schema or load template"]
test --> browse["Explore tables"]
seed --> browse
browse --> pick["Select rows"]
pick --> report["Preview deletion"]
report --> compare["Compare virtual rules"]
report --> history["Review history"]
```

## Workspace data model

```mermaid
erDiagram
direction LR
WORKSPACES ||--o{ REPORTS : stores
WORKSPACES ||--o{ SCENARIOS : defines
REPORTS ||--o{ EFFECTS : predicts
REPORTS ||--o{ EDGES : explains
SCENARIOS ||--o{ OVERRIDES : applies
```

## Preview sequence

```mermaid
sequenceDiagram
participant User
participant API
participant Analyzer
participant PostgreSQL
User->>API: Select records
API->>Analyzer: Start job
Analyzer->>PostgreSQL: Open read only snapshot
Analyzer->>PostgreSQL: Discover keys and constraints
loop Each reachable batch
Analyzer->>PostgreSQL: Fetch referencing rows
PostgreSQL-->>Analyzer: Return typed values
end
Analyzer->>Analyzer: Reconcile actions
Analyzer-->>API: Report and coverage
API-->>User: Inspect paths and warnings
```

## Constraint evaluation

```mermaid
flowchart LR
fk{"Delete rule"} -->|"Cascade"| schedule["Schedule child once"]
fk -->|"Set null or default"| valid{"Valid value?"}
valid -->|"Yes"| update["Record change"]
valid -->|"No"| block["Report blocker"]
valid -->|"Unknown"| warn["Mark uncertain"]
fk -->|"Restrict or no action"| survives{"Reference survives?"}
survives -->|"Yes"| block
survives -->|"Timing unclear"| warn
survives -->|"No"| pass["No remaining conflict"]
```

## Customer 101

```mermaid
flowchart LR
root["Customer 101"] --> a["Order 201"]
root --> b["Order 202"]
root --> addr["Address 501"]
root -.->|"Clear customer"| x["Ticket 601"]
root -.->|"Clear customer"| y["Ticket 602"]
a --> i["Item 301"]
a --> j["Item 302"]
a --> p["Payment 401"]
b --> k["Item 303"]
b --> q["Payment 402"]
```

## Delivery roadmap

```mermaid
flowchart LR
a["Weeks 1–2 • Foundation"] --> b["Weeks 3–5 • Analyzer"]
b --> c["Weeks 6–7 • Workspace"]
c --> d["Weeks 8–9 • Sandbox"]
d --> e["Week 10 • Scenarios"]
e --> f["Weeks 11–12 • Verification and release"]
```

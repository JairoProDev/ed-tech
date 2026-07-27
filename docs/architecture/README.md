# Architecture decision records

Each record states a decision, why it was taken, and — most importantly — what
would make it wrong. A record that cannot be falsified is advocacy, not
engineering.

| #                                    | Decision                                                     |
| ------------------------------------ | ------------------------------------------------------------ |
| [001](001-pure-domain-core.md)       | The domain engine performs no I/O                            |
| [002](002-append-only-ledger.md)     | The evidence ledger is append-only, enforced by the database |
| [003](003-kysely-over-orm.md)        | Kysely rather than an ORM                                    |
| [004](004-safe-item-containment.md)  | Answer-key containment is structural, not procedural         |
| [005](005-retention-objectives.md)   | The scheduler optimises for three distinct objectives        |
| [006](006-delivery-mode-taxonomy.md) | Remote deliverability is classified per learning outcome     |

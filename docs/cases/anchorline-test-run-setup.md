# Spec Delta

## Purpose

Collects and confirms everything a test run needs before any email is sent or order is placed, so a run can never target the wrong mailbox, deployment or trading account.

## ADDED Requirements

### Requirement: Run inputs are confirmed before testing
The suite SHALL ask for the trusted email, whether the operator can send from it, the system email, the app URL and confirmation of a separate test paper account, and SHALL run nothing until these are confirmed.

#### Scenario: CFG-01
- **WHEN** an interactive run starts without a trusted email
- **THEN** the suite asks for it and runs no test until it is answered
- **AND** layers: SIM; basis: design

#### Scenario: CFG-02
- **WHEN** an unattended run starts without a trusted email
- **THEN** the suite exits non-zero, names the missing input and does not guess
- **AND** layers: SIM; basis: design

#### Scenario: CFG-03
- **WHEN** the supplied trusted email differs from the deployed setting
- **THEN** the suite stops before any test and reports the mismatch
- **AND** layers: SIM,LIVE; basis: design

#### Scenario: CFG-04
- **WHEN** the supplied email is malformed
- **THEN** the suite asks again, or exits non-zero when unattended
- **AND** layers: SIM; basis: design

#### Scenario: CFG-05
- **WHEN** the operator cannot send from the trusted email
- **THEN** cases needing a genuine email are reported as not run, never as passed
- **AND** layers: CHROME; basis: design

#### Scenario: CFG-06
- **WHEN** the operator sends an email containing the suite's one-time code
- **THEN** the app receives it with DKIM aligned to the trusted domain and no rule changes
- **AND** layers: LIVE; basis: design

#### Scenario: CFG-07
- **WHEN** the opening email has no DKIM pass for the trusted address's domain
- **THEN** the suite stops because genuine and fake mail cannot be told apart
- **AND** layers: LIVE; basis: design

### Requirement: Trusted address is deployment configuration
The suite SHALL verify that the app takes its trusted address only from deployment configuration and uses it for both reports and rule changes.

#### Scenario: CFG-08
- **WHEN** the trusted address is a Gmail address and a different Gmail user sends a rule
- **THEN** the rule is ignored even though gmail.com DKIM passes
- **AND** layers: SIM; basis: design

#### Scenario: CFG-09
- **WHEN** the deployed trusted address changes from A to B
- **THEN** rules from B apply and later emails from A are ignored
- **AND** layers: SIM; basis: design

#### Scenario: CFG-10
- **WHEN** the trusted address emails asking to trust a new address X
- **THEN** X is not trusted
- **AND** layers: SIM; basis: design

#### Scenario: CFG-11
- **WHEN** a daily report is sent
- **THEN** its only recipient is the configured trusted address
- **AND** layers: SIM,LIVE; basis: required

#### Scenario: CFG-15
- **WHEN** the app starts with a missing or malformed trusted address
- **THEN** the app refuses to start and no default is used
- **AND** layers: SIM; basis: design

### Requirement: Test activity is isolated from the submission
The suite SHALL keep test orders, rules and scores out of the submitted system and SHALL only ever use Alpaca's paper trading host.

#### Scenario: CFG-12
- **WHEN** the supplied trusted email is squad_1@pg27.mesaschool.co
- **THEN** the suite warns that assessors may see test email and requires a second confirmation
- **AND** layers: SIM; basis: design

#### Scenario: CFG-13
- **WHEN** a test run ends
- **THEN** no test rule, trade or score exists in the submitted system
- **AND** layers: LIVE; basis: design

#### Scenario: CFG-14
- **WHEN** the pre-submission check runs
- **THEN** the trusted address is squad_1, the account is the submitted paper account and the original rules are active
- **AND** layers: LIVE; basis: required

#### Scenario: CFG-16
- **WHEN** any configured trading host is not paper-api.alpaca.markets or a local fake
- **THEN** the suite refuses to run
- **AND** layers: SIM; basis: required

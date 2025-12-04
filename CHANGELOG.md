# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.0.0] - 2025-12-04

Initial public release.

### Features

- Content-addressable file storage using SHA-1 hashing
- Git-like version control with commits and history
- Multiple storage backend support via Operations interface
- Built-in implementations: LocalFSOperations, MemoryFSOperations
- Cloud storage examples for Azure, GCS, AWS S3, Cloudflare R2, Backblaze B2
- Commit tagging for named versions
- Merge strategies for tree operations
- Typed error hierarchy with context
- Configurable logging (ConsoleLogger, WarningsLogger, NoOpLogger)
- Full TypeScript support with branded types for type safety

import process from "node:process"
import { beforeEach, expect } from "bun:test"

// Isolated test daemons must never source the developer's shell profiles.
process.env.SHELL = ""

beforeEach(() => expect.hasAssertions())

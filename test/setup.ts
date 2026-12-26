import { beforeEach } from "vitest";
import {
  clearJwksCache,
  useStorageReset
} from "@dynamicagents/gates-core/testing";

// Every spec starts from an empty gate: no stored state, and no key cached from
// the case before, whose stub served the same address with another key.
useStorageReset();
beforeEach(() => clearJwksCache());

import { CONFIG_DIR_NAME, getAgentDir } from "@earendil-works/pi-coding-agent";
import { parse } from "yaml";
import { registerGuard, type GuardExtensionAPI } from "./guard.ts";

export default function guard(pi: GuardExtensionAPI): void {
  registerGuard(pi, { agentDir: getAgentDir(), configDirName: CONFIG_DIR_NAME, parseYaml: parse });
}

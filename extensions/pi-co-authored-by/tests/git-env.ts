export function createIsolatedGitEnvironment(): NodeJS.ProcessEnv {
	const env = { ...process.env };
	for (const key of Object.keys(env)) {
		if (key.startsWith("GIT_") || key.startsWith("PI_CO_AUTHORED_BY_") || key === "PI_SESSION_ID" || key === "PI_TOOL_CALL_ID") {
			delete env[key];
		}
	}
	env.GIT_CONFIG_GLOBAL = "/dev/null";
	env.GIT_CONFIG_SYSTEM = "/dev/null";
	return env;
}

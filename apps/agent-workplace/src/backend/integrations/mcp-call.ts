import { McpAuthRequiredError, McpHttpError } from "@earendil-works/pi-mcp";

export interface McpCallOptions {
	signal?: AbortSignal;
	timeoutMs?: number;
}

export function redact(text: string, secret?: string): string {
	return secret ? text.split(secret).join("[redacted]") : text;
}

export function safeReason(error: unknown, secret?: string): string {
	if (error instanceof McpAuthRequiredError || (error instanceof McpHttpError && error.status === 401))
		return "Microsoft 365 requires authentication. Run pi mcp login microsoft365.";
	return redact(error instanceof Error ? error.message : String(error), secret)
		.replace(/Bearer\s+\S+/gi, "Bearer [redacted]")
		.slice(0, 400);
}

export function waitFor<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
	if (signal.aborted) return Promise.reject(signal.reason);
	return new Promise((resolve, reject) => {
		const abort = () => reject(signal.reason);
		signal.addEventListener("abort", abort, { once: true });
		promise.then(resolve, reject).finally(() => signal.removeEventListener("abort", abort));
	});
}

export function callLifetime(options: McpCallOptions, parent?: AbortSignal) {
	const controller = new AbortController();
	const timer = setTimeout(
		() => controller.abort(new Error("Microsoft 365 request timed out.")),
		options.timeoutMs ?? 30_000,
	);
	const signal = AbortSignal.any([
		controller.signal,
		...(parent ? [parent] : []),
		...(options.signal ? [options.signal] : []),
	]);
	return { signal, dispose: () => clearTimeout(timer) };
}

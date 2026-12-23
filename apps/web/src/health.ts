/** Returns whether the server answers its health check successfully. */
export async function checkHealth(signal?: AbortSignal): Promise<boolean> {
  try {
    const response = await fetch('/health', signal ? { signal } : {});
    return response.ok;
  } catch {
    return false;
  }
}

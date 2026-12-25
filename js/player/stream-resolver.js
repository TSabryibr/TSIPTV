/**
 * Resolve HTTP 301/302 load-balancer redirects before handing a stream URL to Samsung AVPlay.
 * Aborts the fetch immediately after headers arrive so no stream body is downloaded.
 */
export async function resolveStreamUrl(url, fetchImpl = fetch, timeoutMs = 2500) {
    const clean = String(url || "").trim();
    if (!/^https?:\/\//i.test(clean)) return clean;

    const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
    try {
        const res = await fetchImpl(clean, {
            method: "GET",
            redirect: "follow",
            signal: controller ? controller.signal : undefined
        });
        const finalUrl = res && res.url ? res.url : clean;
        if (controller) controller.abort();
        return finalUrl;
    } catch {
        return clean;
    } finally {
        if (timer) clearTimeout(timer);
    }
}

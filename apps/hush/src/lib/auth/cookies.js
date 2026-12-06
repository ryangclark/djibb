// @ts-check
/**
 * Page-set cookies on the Hush origin. Always `Path=/` and
 * `SameSite=Strict`; `Secure` except on the http dev origin. Not
 * HttpOnly: the page needs the token for its djibb Bearer calls, which is
 * the same exposure Web Storage had.
 */

/**
 * @typedef {object} CookieAttrs
 * @property {number} [maxAgeSeconds] Omit for a session cookie, which the
 *   browser drops when it closes.
 */

/**
 * @typedef {object} CookieJar
 * @property {(name: string) => string | null} get
 * @property {(name: string, value: string, attrs: CookieAttrs) => void} set
 * @property {(name: string) => void} remove
 */

/**
 * @param {string} name
 * @param {string} value
 * @param {CookieAttrs & { secure: boolean }} attrs
 */
export function serializeCookie(name, value, { maxAgeSeconds, secure }) {
	let cookie = `${name}=${encodeURIComponent(value)}; Path=/; SameSite=Strict`;
	if (maxAgeSeconds !== undefined) cookie += `; Max-Age=${Math.floor(maxAgeSeconds)}`;
	if (secure) cookie += '; Secure';
	return cookie;
}

/**
 * @param {string} cookieString `document.cookie`
 * @param {string} name
 * @returns {string | null} the decoded value, or null if absent, empty or malformed
 */
export function readCookie(cookieString, name) {
	for (const part of cookieString.split(';')) {
		const eq = part.indexOf('=');
		if (eq === -1 || part.slice(0, eq).trim() !== name) continue;
		const raw = part.slice(eq + 1).trim();
		if (!raw) return null;
		try {
			return decodeURIComponent(raw);
		} catch {
			return null;
		}
	}
	return null;
}

/**
 * @param {{ doc?: { cookie: string }, secure?: boolean }} [input]
 *   `secure` defaults to whether the page is served over https.
 * @returns {CookieJar}
 */
export function documentCookieJar({ doc, secure } = {}) {
	const d = () => doc ?? globalThis.document;
	const isSecure = () => secure ?? globalThis.location?.protocol === 'https:';
	return {
		get: (name) => (d() ? readCookie(d().cookie, name) : null),
		set: (name, value, attrs) => {
			if (d()) d().cookie = serializeCookie(name, value, { ...attrs, secure: isSecure() });
		},
		remove: (name) => {
			if (d()) d().cookie = serializeCookie(name, '', { maxAgeSeconds: 0, secure: isSecure() });
		}
	};
}

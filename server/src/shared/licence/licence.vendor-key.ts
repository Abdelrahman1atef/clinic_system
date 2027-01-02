/**
 * The key a licence is verified against: ours, compiled into the build, and not configurable.
 *
 * It is a constant rather than an environment variable on purpose. A clinic that could point its installation at a key of its own could issue itself a
 * licence for ever, and the one place that decision belongs is a build we produced. Rotating it is therefore a release, which is the cost of the
 * property: a licence signed by a key this build does not carry is `tampered`, and the Owner is told the file was not issued by us.
 *
 * The value is the vendor public key in SPKI PEM, generated once by `server/src/cli/licence-keygen.ts`, whose private half never enters this
 * repository, this build or any clinic's machine. Until a key is pasted here the constant is empty, and every licence is refused - which is the
 * honest state of a build that cannot yet recognise one.
 */
export const VENDOR_LICENCE_PUBLIC_KEY = '';

/** True when this build carries a vendor key at all. A build without one cannot accept a licence, and says so rather than guessing. */
export const hasVendorKey = (): boolean => VENDOR_LICENCE_PUBLIC_KEY.trim() !== '';

/** The key a verifier should use. Empty when this build carries none - the caller refuses with that sentence instead of a signature error. */
export const vendorLicencePublicKey = (): string => VENDOR_LICENCE_PUBLIC_KEY.trim();

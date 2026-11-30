/** Whether a file's uploaded bytes match its declared MIME type (set by the verification worker). */
export enum FileContentStatus {
	/** Uploaded (or not yet) but not checked: no URL is served. */
	Pending = 'PENDING',
	/** The bytes match the declared type: URLs and image variants are served. */
	Verified = 'VERIFIED',
	/** The bytes don't match: the object is deleted and no URL is ever served. */
	Rejected = 'REJECTED',
}

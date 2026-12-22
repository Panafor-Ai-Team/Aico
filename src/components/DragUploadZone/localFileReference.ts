/**
 * Non-media files above this size are referenced by local path instead of uploaded when the run
 * can read this machine's filesystem.
 *
 * Uploading parses the whole file into text that is inlined into the prompt; large spreadsheets,
 * CSV exports, and logs overflow the context window that way. Local tools can page, grep, or
 * script over the original file instead.
 */
export const LOCAL_PATH_REFERENCE_MIN_FILE_SIZE = 1024 * 1024;

const isMediaFile = (file: File) =>
  file.type.startsWith('image') || file.type.startsWith('video') || file.type.startsWith('audio');

export const shouldReferenceLocalFile = (file: File) =>
  !isMediaFile(file) && file.size > LOCAL_PATH_REFERENCE_MIN_FILE_SIZE;

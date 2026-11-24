import { createWriteStream, existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Writable } from 'node:stream';

/**
 * Utility class for safely storing temporary files
 */
export class TempFileManager {
  private readonly tempDir: string;
  private filePaths: Set<string> = new Set();

  constructor(dirname: string) {
    // Create unique temporary directory (cross-platform safe)
    this.tempDir = mkdtempSync(path.join(tmpdir(), dirname));
    // Register cleanup hook for process exit
    process.on('exit', this.onExit);
    process.on('uncaughtException', this.onUncaughtException);
    process.on('SIGINT', this.onSignal);
    process.on('SIGTERM', this.onSignal);
  }

  /**
   * Write file bytes or stream directly from storage.
   */
  async writeTempFile(
    data: Uint8Array | ReadableStream<Uint8Array>,
    name: string,
  ): Promise<string> {
    // Sanitize filename to prevent path traversal (GHSA-2g9j-v25c-4j97)
    const safeName = path.basename(name);
    const filePath = path.resolve(this.tempDir, safeName);

    try {
      if ('pipeTo' in data) {
        await data.pipeTo(Writable.toWeb(createWriteStream(filePath)));
      } else {
        writeFileSync(filePath, data);
      }
      this.filePaths.add(filePath);
      return filePath;
    } catch (error) {
      this.cleanup(); // Immediately cleanup on write failure
      throw new Error(`Failed to write temp file: ${(error as Error).message}`, { cause: error });
    }
  }

  /**
   * Safely cleanup temporary resources
   */
  cleanup(): void {
    if (existsSync(this.tempDir)) {
      // Recursively delete directory and its contents
      rmSync(this.tempDir, { force: true, recursive: true });
      this.filePaths.clear();
    }
    process.off('exit', this.onExit);
    process.off('uncaughtException', this.onUncaughtException);
    process.off('SIGINT', this.onSignal);
    process.off('SIGTERM', this.onSignal);
  }

  private onExit = () => this.cleanup();

  private onUncaughtException = (error: Error) => {
    console.error('Uncaught exception, cleaning temp files:', error);
    this.cleanup();
    process.exit(1);
  };

  private onSignal = () => {
    this.cleanup();
    process.exit(0);
  };
}

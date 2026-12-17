/** Reject an already-cancelled operation before acquiring tokenizer resources. */
export declare function throwIfAborted(signal?: AbortSignal): void;
/**
 * Follow the abort signal while closing waits for pending reads, after the tokenizer has detached its signal.
 * A pending read may settle only once it is aborted.
 * @param aborted - Whether the tokenizer is aborted already, which an aborted signal must not repeat
 * @returns Function to stop following the signal
 */
export declare function followAbort(signal: AbortSignal | undefined, aborted: boolean, abort: () => Promise<void>): () => void;

/** Returns a function that runs async jobs one at a time, in order. A failed job doesn't block the next. */
export function createSerialQueue(): <T>(job: () => Promise<T>) => Promise<T> {
    let tail: Promise<unknown> = Promise.resolve();
    return (job) => {
        const run = tail.then(job);
        tail = run.catch(() => undefined);
        return run;
    };
}

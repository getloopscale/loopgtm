/**
 * Stops a child process: SIGTERM, then SIGKILL when it has not exited within `graceMs`. A process
 * that already exited returns at once, since its exit event will not fire again. Waiting with no
 * limit let one helper that ignored SIGTERM hold every later request (#293).
 */
export async function stopProcess(child, graceMs) {
  if (child.exitCode !== null || child.signalCode !== null) return
  const exited = new Promise((resolve) => child.once('exit', resolve))
  child.kill('SIGTERM')
  const timer = new Promise((resolve) => setTimeout(() => resolve(false), graceMs))
  if ((await Promise.race([exited.then(() => true), timer])) === true) return
  child.kill('SIGKILL')
  await exited
}

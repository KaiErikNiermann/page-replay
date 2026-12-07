// Loaded by the page the Bombadil explorer drives (/explore.html, the witness page with this
// script): starts the recorder at load. The explorer's checkpoint action calls checkpoint(),
// which waits for the page to settle, posts the segment (the recording and the witness state at
// its end) to the server and reloads, so every segment starts from a fresh page, the state a
// recording can restore.
/* global PageReplayRecorder, witnessState */
const recorder = PageReplayRecorder.createRecorder({});
recorder.start();

// The explorer's checkpoint action calls it by this name.
Reflect.set(globalThis, "checkpoint", async () => {
  let last = "";
  for (let i = 0; i < 40; i++) {
    await new Promise((resolve) => setTimeout(resolve, 150));
    const now = JSON.stringify(witnessState());
    if (now === last) break;
    last = now;
  }
  const live = witnessState();
  const recording = recorder.stop();
  const response = await fetch("/segment", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ recording, live }),
  });
  // After the explorer's action has returned, so the reload does not cut it off.
  if (response.ok) setTimeout(() => location.reload(), 0);
  else document.documentElement.dataset["segmentError"] = String(response.status);
});

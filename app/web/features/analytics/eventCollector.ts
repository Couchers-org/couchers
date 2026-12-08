/**
 * Analytics Event Collector
 *
 * Tracks user behavior and app performance by collecting events (page views,
 * button clicks, errors, etc.) and sending them to our backend for analysis.
 *
 * HOW IT WORKS:
 * - Events are queued in the user's browser temporarily
 * - They're sent to the server in batches every 3 seconds
 * - Events stay in the queue until the server has answered, so a failed send is retried
 * - If sending fails, we retry with exponential backoff
 * - When the user leaves the page, remaining events are sent immediately
 * - Failed sends, and sends whose outcome we never saw because the page went away, are reported as
 *   diagnostics.* events so that data loss can be measured
 *
 * BACKEND INTEGRATION:
 * - Events are sent to the backend's ReportDiagnostics endpoint
 * - Backend stores them permanently in the database for analytics and debugging
 *
 * USAGE:
 * 1. Call initializeCollector() once when your app starts
 * 2. Use logEvent() anywhere to track actions
 * 3. Call destroyCollector() when cleaning up (e.g., on app unmount)
 */

import { DiagnosticEvent, reportDiagnostics } from "service/diagnostics";

const FLUSH_INTERVAL_MS = 3_000;
const MAX_BATCH_SIZE = 100;
const INITIAL_FLUSH_DELAY_MS = 150;
const MAX_BACKOFF_MS = 60_000;
const PENDING_BATCH_KEY_PREFIX = "diagnostics.pending_batch.";

const API_BASE_URL = (process.env.NEXT_PUBLIC_API_BASE_URL || process.env.EXPO_PUBLIC_API_BASE_URL)!;

const FRONTEND_VERSION = process.env.NEXT_PUBLIC_VERSION ?? "unknown";

interface QueuedEvent {
  tag: string;
  properties: Record<string, unknown>;
  value: number;
  occurred: Date;
}

type BeaconTrigger = "visibility_hidden" | "before_unload" | "hidden_log" | "destroy";

interface PendingBatch {
  id: string;
  count: number;
  sentAt: number;
  trigger: BeaconTrigger;
  failed: boolean;
}

// Module-level state
let eventQueue: QueuedEvent[] = [];
const inFlight = new Set<QueuedEvent>();
const ownPendingBatchIds = new Set<string>();
let flushTimerId: ReturnType<typeof setTimeout> | null = null;
let hasFlushedOnce = false;
let isDestroyed = false;
let consecutiveFailures = 0;
let hiddenFlushQueued = false;

// Calculate backoff interval based on consecutive failures
function getFlushInterval(): number {
  if (consecutiveFailures === 0) return FLUSH_INTERVAL_MS;
  return Math.min(FLUSH_INTERVAL_MS * Math.pow(2, consecutiveFailures), MAX_BACKOFF_MS);
}

// Schedule the next flush with current interval
function scheduleFlush(): void {
  if (flushTimerId || isDestroyed) return;

  flushTimerId = setTimeout(() => {
    flushTimerId = null;
    flush();
  }, getFlushInterval());
}

function isPageHidden(): boolean {
  return typeof document !== "undefined" && document.visibilityState === "hidden";
}

function hasUnsentEvents(): boolean {
  return eventQueue.some((event) => !inFlight.has(event));
}

// Events stay in the queue while being sent, and only leave it once the server has answered.
function takeBatch(limit: number): QueuedEvent[] {
  const batch = eventQueue.filter((event) => !inFlight.has(event)).slice(0, limit);
  batch.forEach((event) => inFlight.add(event));
  return batch;
}

function releaseBatch(batch: QueuedEvent[]): void {
  batch.forEach((event) => inFlight.delete(event));
}

function confirmBatch(batch: QueuedEvent[]): void {
  const sent = new Set(batch);
  releaseBatch(batch);
  eventQueue = eventQueue.filter((event) => !sent.has(event));
}

// Convert queued events to diagnostic events format
function toDiagnosticEvents(events: QueuedEvent[]): DiagnosticEvent[] {
  return events.map((event) => ({
    tag: event.tag,
    propertiesJson: JSON.stringify(event.properties),
    value: event.value,
    occurred: event.occurred,
  }));
}

// Each sent batch is recorded under its own localStorage key until its outcome is known, so that the next page
// load in this browser, in any tab, can report batches that never got one. Every batch has its own key because
// tabs share localStorage and must not overwrite each other's records. Storage can be blocked or full, in which
// case we only lose the loss estimate.
function pendingBatchKey(id: string): string {
  return PENDING_BATCH_KEY_PREFIX + id;
}

function storePendingBatch(batch: PendingBatch): void {
  ownPendingBatchIds.add(batch.id);
  try {
    localStorage.setItem(pendingBatchKey(batch.id), JSON.stringify(batch));
  } catch {
    // See above.
  }
}

function removePendingBatch(id: string): void {
  ownPendingBatchIds.delete(id);
  try {
    localStorage.removeItem(pendingBatchKey(id));
  } catch {
    // See above.
  }
}

function markPendingBatchFailed(id: string): void {
  try {
    const stored = localStorage.getItem(pendingBatchKey(id));
    if (stored) localStorage.setItem(pendingBatchKey(id), JSON.stringify({ ...JSON.parse(stored), failed: true }));
  } catch {
    // See above.
  }
}

// Removes and returns every recorded batch, including those of other tabs.
function takePendingBatches(): PendingBatch[] {
  const batches: PendingBatch[] = [];
  try {
    const keys = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)).filter((key) =>
      key?.startsWith(PENDING_BATCH_KEY_PREFIX),
    );
    for (const key of keys) {
      const stored = localStorage.getItem(key!);
      localStorage.removeItem(key!);
      if (stored) batches.push(JSON.parse(stored));
    }
  } catch {
    // See above.
  }
  ownPendingBatchIds.clear();
  return batches;
}

function newBatchId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

// Send events via gRPC with retry logic
function flush(): void {
  const batch = takeBatch(MAX_BATCH_SIZE);
  if (batch.length === 0) return;

  hasFlushedOnce = true;

  reportDiagnostics(toDiagnosticEvents(batch), FRONTEND_VERSION)
    .then(() => {
      consecutiveFailures = 0;
      confirmBatch(batch);
    })
    .catch(() => {
      releaseBatch(batch);
      consecutiveFailures++;
      if (!isDestroyed && !flushTimerId) {
        scheduleFlush();
      }
    });

  // Schedule next flush if there are remaining events
  if (hasUnsentEvents() && !flushTimerId && !isDestroyed) {
    scheduleFlush();
  }
}

/**
 * Flush via fetch with keepalive (works during page unload).
 *
 * The batch carries a diagnostics.beacon_sent event with its id, so that a batch we never saw an outcome for
 * can later be matched against what the server received.
 */
function flushViaBeacon(trigger: BeaconTrigger): void {
  // The backend accepts at most MAX_BATCH_SIZE events per request, and one slot is taken by diagnostics.beacon_sent.
  const batch = takeBatch(MAX_BATCH_SIZE - 1);
  if (batch.length === 0) return;

  hasFlushedOnce = true;

  const batchId = newBatchId();
  const sentAt = Date.now();
  const visibilityAtSend = document.visibilityState;

  const body = JSON.stringify({
    frontendVersion: FRONTEND_VERSION,
    infos: [
      {
        tag: "diagnostics.beacon_sent",
        propertiesJson: JSON.stringify({ batch_id: batchId, count: batch.length, trigger }),
        value: 1,
        occurred: new Date(sentAt).toISOString(),
      },
      ...batch.map((event) => ({
        tag: event.tag,
        propertiesJson: JSON.stringify(event.properties),
        value: event.value,
        occurred: event.occurred.toISOString(),
      })),
    ],
  });

  storePendingBatch({ id: batchId, count: batch.length, sentAt, trigger, failed: false });

  // Once the queue is empty, events from earlier failed batches have been delivered too.
  const onSuccess = () => {
    confirmBatch(batch);
    removePendingBatch(batchId);
    if (eventQueue.length === 0) [...ownPendingBatchIds].forEach(removePendingBatch);
  };

  const onFailure = (error: unknown) => {
    releaseBatch(batch);
    markPendingBatchFailed(batchId);
    logInternalEvent("diagnostics.send_failed", {
      batch_id: batchId,
      trigger,
      count: batch.length,
      visibility_at_send: visibilityAtSend,
      visibility_at_failure: document.visibilityState,
      online: navigator.onLine,
      elapsed_ms: Date.now() - sentAt,
      error: error instanceof Error ? `${error.name}: ${error.message}` : String(error),
    });
  };

  try {
    fetch(`${API_BASE_URL}/org.couchers.bugs.Bugs/ReportDiagnostics`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      keepalive: true,
      body,
    }).then(onSuccess, onFailure);
  } catch (error) {
    onFailure(error);
  }
}

// Report batches that the previous page sent without ever seeing an outcome.
function reportUnconfirmedBatches(): void {
  for (const batch of takePendingBatches()) {
    logEvent("diagnostics.unconfirmed_batch", {
      batch_id: batch.id,
      count: batch.count,
      trigger: batch.trigger,
      failed: batch.failed,
      age_ms: Date.now() - batch.sentAt,
    });
  }
}

// Event handlers for page visibility and unload
function handleVisibilityChange(): void {
  if (isPageHidden()) {
    flushViaBeacon("visibility_hidden");
  } else if (hasUnsentEvents()) {
    requestFlush();
  }
}

function handleBeforeUnload(): void {
  flushViaBeacon("before_unload");
}

// Initialize event listeners (browser only)
function initializeListeners(): void {
  if (typeof window === "undefined") return;

  document.addEventListener("visibilitychange", handleVisibilityChange);
  window.addEventListener("beforeunload", handleBeforeUnload);
}

// Clean up event listeners
function cleanupListeners(): void {
  if (typeof window === "undefined") return;

  document.removeEventListener("visibilitychange", handleVisibilityChange);
  window.removeEventListener("beforeunload", handleBeforeUnload);
}

function enqueue(tag: string, properties: Record<string, unknown>, value: number): void {
  eventQueue.push({ tag, properties, value, occurred: new Date() });
}

function requestFlush(): void {
  // A hidden page may be frozen or discarded before any timer fires, and web vitals report their final values as
  // the page is hidden, possibly after our own visibilitychange flush has already run.
  if (isPageHidden()) {
    if (!hiddenFlushQueued) {
      hiddenFlushQueued = true;
      queueMicrotask(() => {
        hiddenFlushQueued = false;
        flushViaBeacon("hidden_log");
      });
    }
    return;
  }

  if (!hasFlushedOnce) {
    // Batch the initial events (e.g. session.started + first page.viewed)
    // together with a short delay instead of flushing immediately
    if (!flushTimerId) {
      flushTimerId = setTimeout(() => {
        flushTimerId = null;
        flush();
      }, INITIAL_FLUSH_DELAY_MS);
    }
  } else if (!flushTimerId) {
    scheduleFlush();
  }
}

// Events about the collector itself must not trigger a hidden-page flush, which could fail and log again in a loop.
function logInternalEvent(tag: string, properties: Record<string, unknown>): void {
  if (isDestroyed) return;

  enqueue(tag, properties, 1);
  if (!isPageHidden()) requestFlush();
}

/**
 * Track a user action or app event.
 *
 * Use this whenever something meaningful happens that you want to measure
 * (e.g., "page.viewed", "button.clicked", "search.performed").
 *
 * @param eventType - Name of the event (e.g., "page.viewed")
 * @param properties - Additional data about the event (e.g., {path: "/dashboard"})
 * @param value - Numeric value to associate (defaults to 1)
 *
 * @example
 * logEvent("search.performed", { query: "Paris", results: 42 });
 * logEvent("button.clicked", { button_id: "submit" });
 */
export function logEvent(eventType: string, properties: Record<string, unknown> = {}, value = 1): void {
  if (isDestroyed) return;

  enqueue(eventType, properties, value);
  requestFlush();
}

/**
 * Stop tracking and send any remaining events.
 *
 * Call this when cleaning up (e.g., when unmounting your app's root component).
 * Any events still in the queue will be sent immediately.
 */
export function destroyCollector(): void {
  isDestroyed = true;

  if (flushTimerId) {
    clearTimeout(flushTimerId);
    flushTimerId = null;
  }

  cleanupListeners();
  flushViaBeacon("destroy");
}

/**
 * Set up the event collector to start tracking.
 *
 * Call this once when your app starts (typically in your root provider).
 * This enables automatic event flushing when users close their tab or
 * switch away from the page.
 */
export function initializeCollector(): void {
  if (typeof window === "undefined") return;
  initializeListeners();
  reportUnconfirmedBatches();
}

/**
 * Reset the collector to a clean state.
 *
 * FOR TESTING ONLY - clears the queue and resets all internal state.
 * Call this in your test setup to ensure tests don't affect each other.
 */
export function _resetCollectorState(): void {
  eventQueue = [];
  inFlight.clear();
  flushTimerId = null;
  hasFlushedOnce = false;
  isDestroyed = false;
  consecutiveFailures = 0;
  hiddenFlushQueued = false;
  takePendingBatches();

  // Re-initialize listeners for tests (they may have been cleaned up)
  cleanupListeners();
  initializeListeners();
}

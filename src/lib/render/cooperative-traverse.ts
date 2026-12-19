import * as THREE from "three";

export interface CooperativeTraverseOptions {
  /** Maximum time to spend in one browser task before yielding to rendering and input. */
  budgetMs?: number;
  /** Injectable clock and yield for deterministic checks. */
  now?: () => number;
  yieldToHost?: () => Promise<void>;
}

const yieldTask = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
let enabled = false;

/** The cooperative traversal is opt-in; ordinary loads keep Three's synchronous traversal by default. */
export function setCooperativeTraversalEnabled(on: boolean): void {
  enabled = on;
}

/**
 * Visits an Object3D tree in Three's preorder while yielding during large scene preparation. This keeps loading overlays,
 * input, and other browser work moving when a circuit has thousands of nodes.
 */
export async function traverseObjectCooperatively(
  root: THREE.Object3D,
  visit: (object: THREE.Object3D) => void,
  { budgetMs = 5, now = () => performance.now(), yieldToHost = yieldTask }: CooperativeTraverseOptions = {}
): Promise<void> {
  if (!enabled) {
    root.traverse(visit);
    return;
  }
  const budget = Math.max(1, budgetMs);
  const stack = [root];
  let sliceStarted = now();

  while (stack.length) {
    const object = stack.pop()!;
    visit(object);
    for (let i = object.children.length - 1; i >= 0; i--) stack.push(object.children[i]);

    if (stack.length && now() - sliceStarted >= budget) {
      await yieldToHost();
      sliceStarted = now();
    }
  }
}

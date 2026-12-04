/**
 * Sprint 182 (#1183's review): one registry of dictation controllers for every place that dictates (the editor's
 * webviews and the AI sheet's prompt box), so "is any dictation running" sees them all: the model can't be removed
 * under a running transcription, whichever place started it. Dependency-free, so it is testable without VS Code.
 */
export interface ActiveController {
  isActive(): boolean;
  cleanup(): void;
}

export class ControllerRegistry<K, C extends ActiveController> {
  private readonly controllers = new Map<K, C>();

  get(key: K): C | undefined {
    return this.controllers.get(key);
  }

  set(key: K, controller: C): void {
    this.controllers.set(key, controller);
  }

  /** Clean up and forget one place's controller. */
  dispose(key: K): void {
    this.controllers.get(key)?.cleanup();
    this.controllers.delete(key);
  }

  /** Whether any place's dictation is running. */
  anyActive(): boolean {
    return [...this.controllers.values()].some((controller) => controller.isActive());
  }
}

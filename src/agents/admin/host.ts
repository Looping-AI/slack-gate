import { TaskHost } from "@dynamicagents/agents-core/task";
import { TASK_RECONCILE } from "@/config";
import { copy } from "../copy";

/**
 * The admin tenant's task host: it owns each A2A task the gate hands the
 * admin, and core's `OneStepWorkflow` runs it on `AdminIdentity`. One
 * instance, named by the caller scope core composes from this gate's origin
 * and the identity key dispatch mints (`{origin}#admin`).
 */
export class AdminHost extends TaskHost<Env> {
  protected readonly copy = copy;
  protected readonly workflowBinding: string = "ONE_STEP_WORKFLOW";
  protected readonly hostBinding: string = "AdminHost";
  protected readonly stepAgentBinding: string = "AdminIdentity";
  protected readonly reconcile = TASK_RECONCILE;
}

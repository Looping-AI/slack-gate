import { TaskHost } from "@dynamicagents/agents-core/task";
import { TASK_RECONCILE } from "@/config";
import { copy } from "../copy";

/**
 * The onboarding tenant's task host, one per direct-message channel, named by
 * the caller scope core composes from this gate's origin and the identity
 * key dispatch mints (`{origin}#onboarding:{dmChannelId}`). Core's
 * `OneStepWorkflow` runs its tasks on `OnboardingIdentity`.
 */
export class OnboardingHost extends TaskHost<Env> {
  protected readonly copy = copy;
  protected readonly workflowBinding: string = "ONE_STEP_WORKFLOW";
  protected readonly hostBinding: string = "OnboardingHost";
  protected readonly stepAgentBinding: string = "OnboardingIdentity";
  protected readonly reconcile = TASK_RECONCILE;
}

import { failureFeedbackOptions, type FailureFeedbackContext } from '../../../../src/feedback/feedbackQuoteSafety';
import { vscode } from '../../lib/vscode';
import { ANSWER_FEEDBACK_COPY } from './answerFeedbackCopy';
import { FeedbackLink } from './FeedbackLink';

export function FailureFeedbackLink({ title, line, messageType = 'agent:openFeedback', failure }: {
  title: string;
  line: string;
  messageType?: string;
  failure?: FailureFeedbackContext;
}) {
  return (
    <FeedbackLink onClick={() => {
      vscode.postMessage({ type: messageType, options: failureFeedbackOptions(title, line, failure) });
    }}>
      {ANSWER_FEEDBACK_COPY.tellUsAboutThis}
    </FeedbackLink>
  );
}

import { CardHeader } from "./CardHeader";
import { CardStack } from "./CardStack";
import styles from "./ErrorState.module.css";
import { PillButton } from "./Pill";

export interface ErrorStateProps {
  message: string;
  /**
   * The card's name, when the error is all that the card shows: with several
   * cards in a chat, it says which one failed. Leave it out below a header.
   */
  title?: string;
  /** When provided, renders a retry control that re-invokes the fetch. */
  onRetry?: () => void;
}

/**
 * Shared in-card error state for the MCP Apps: a themed message
 * plus an optional retry affordance, replacing the four inline-styled
 * error divs that offered no way back short of reloading the iframe.
 */
export function ErrorState({ message, title, onRetry }: ErrorStateProps) {
  const error = (
    <div className={styles.errorState} role="alert">
      <div className={styles.message}>{message}</div>
      {onRetry && <PillButton onClick={onRetry}>Try again</PillButton>}
    </div>
  );
  if (!title) return error;
  return (
    <CardStack>
      <CardHeader title={title} />
      {error}
    </CardStack>
  );
}

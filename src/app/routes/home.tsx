import { ScoreView } from '../features/check/ScoreView.tsx';
import { UploadView } from '../features/check/UploadView.tsx';
import { useSession } from '../store/store.tsx';

/** Check: the upload screen until a file is loaded, then the Health Score (docs/ux/03 sections 1 and 2). */
export default function HomeRoute() {
  const { stage } = useSession();
  return stage === 'empty' ? <UploadView /> : <ScoreView />;
}

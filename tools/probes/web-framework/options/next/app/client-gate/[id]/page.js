import { Gate } from './gate';
import { Progress } from '../../jobs/[id]/progress';

export default function ClientGated() {
  return (
    <Gate>
      <Progress />
    </Gate>
  );
}

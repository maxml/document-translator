import { JobPage } from '@/layers/views/job';

// The job id is the whole state of this page: a reload or a shared link reads the job from the API again.
export default async function Page(props: { params: Promise<{ id: string }> }) {
  const { id } = await props.params;
  return <JobPage id={id} />;
}

import { Progress } from './progress';

export default async function Job(props) {
  const { id } = await props.params;
  return (
    <main>
      <h1>Job {id}</h1>
      <Progress />
    </main>
  );
}

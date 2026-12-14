export default function SignIn() {
  return (
    <main>
      <h1>Sign in</h1>
      <form method="post" action="/auth/sign-in">
        <input name="email" type="email" />
        <button type="submit">Sign in</button>
      </form>
    </main>
  );
}

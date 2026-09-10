import { register } from 'register-service-worker'

// The application must launch with the network off and the server unreachable,
// so the shell is precached. Updates are applied on the next launch rather than
// mid-session: reloading underneath someone who is logging a session is worse
// than showing them yesterday's build for another few minutes.
register(process.env.SERVICE_WORKER_FILE, {
  ready () {},
  registered () {},
  cached () {},
  updatefound () {},
  updated () {},
  offline () {},
  error () {}
})

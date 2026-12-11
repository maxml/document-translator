// Ports published on the machine by docker compose. Change one line when a port is busy.
import { asPort, defineSlice } from './slice';

export const portsSlice = defineSlice({
  API_PORT: {
    comment: 'Host port the API is published on',
    parse: asPort,
    local: '4000',
  },
  WEB_PORT: {
    comment: 'Host port the web application is published on',
    parse: asPort,
    local: '3000',
  },
  ADMIN_PORT: {
    comment: 'Host port the administrator application is published on',
    parse: asPort,
    local: '3100',
  },
  STORYBOOK_PORT: {
    comment: 'Host port Storybook is published on',
    parse: asPort,
    local: '6006',
  },
});

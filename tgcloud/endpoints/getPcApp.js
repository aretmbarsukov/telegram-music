import { endpoint } from '../lib/endpoint.js';
import { getPcAppUrl } from '../lib/pc-app.js';

export default endpoint('getPcApp', async () => ({ url: await getPcAppUrl() }));

import { endpoint } from '../lib/endpoint.js';
import { listHistory } from '../lib/library.js';

export default endpoint('listHistory', user => listHistory(user.id));

import { endpoint, requireText } from '../lib/endpoint.js';
import { previewLink } from '../lib/library.js';

export default endpoint('previewLink', (_user, input) => previewLink(requireText(input.url, 2048, 'LINK')), { limit: 20, windowSeconds: 3600 });

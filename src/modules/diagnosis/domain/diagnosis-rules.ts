// ** Types **
import type { Diagnosis, DiagnosisCategory, DiagnosisFacts } from '@/types/diagnosis.types';
import { ACTIONS_BY_CATEGORY, actionsFor } from './action-catalog';

const ADVICE: Record<DiagnosisCategory, Omit<Diagnosis, 'category'>> = {
  healthy: {
    summary: 'Recent deliveries to this endpoint succeeded. Nothing is failing.',
    actions: ['No action needed.'],
  },
  no_data: {
    summary: 'No delivery has been tried for this endpoint yet, so there is nothing to diagnose.',
    actions: ['Check the endpoint subscribes to the event types you publish.', 'Ask again after the first deliveries.'],
  },
  unreachable: {
    summary: 'Your server refused or dropped the connection: nothing is accepting requests at this address.',
    actions: [
      'Check the server and web process are running.',
      'Check the port and that a firewall or load balancer is not blocking it.',
    ],
  },
  dns: {
    summary: 'The hostname in your endpoint URL does not resolve, so we cannot find your server.',
    actions: ['Check the hostname for typos.', 'Check the domain has not expired and its DNS records exist.'],
  },
  tls: {
    summary: 'The HTTPS connection failed: your server’s TLS certificate is not valid for us.',
    actions: [
      'Check the certificate has not expired and matches the hostname.',
      'Serve the full certificate chain, including intermediates.',
    ],
  },
  timeout: {
    summary: 'Your server takes longer to answer than we wait, so deliveries time out.',
    actions: [
      'Reply 2xx right away and do the work afterwards (queue it).',
      'Check the server is not overloaded or stuck on a slow dependency.',
    ],
  },
  server_error: {
    summary: 'Your server answers with 5xx errors: it receives the delivery but fails while handling it.',
    actions: [
      'Check your server logs at the times of the failed deliveries.',
      'Fix the error, then re-send the failed deliveries.',
    ],
  },
  auth_rejected: {
    summary:
      'Your server rejects our requests as unauthorized (401/403), most likely because signature verification fails.',
    actions: [
      'Check your server uses the current signing secret; after a rotation, accept both old and new during the grace period.',
      'Verify the signature over the raw request body, before any JSON parsing.',
    ],
  },
  firewall: {
    summary: 'A firewall or security service in front of your server blocks our requests before they reach your app.',
    actions: [
      'Allow our requests in your firewall or WAF rules for this path.',
      'Check your security service’s event log for the blocked requests.',
    ],
  },
  not_found: {
    summary: 'Your server answers 404/405: the URL path does not exist or does not accept POST.',
    actions: ['Check the endpoint URL path matches the route on your server.', 'Make sure the route accepts POST.'],
  },
  gone: {
    summary: 'Your server answered 410 Gone, which tells us to stop: we gave up on these deliveries at once.',
    actions: [
      'If this endpoint is retired, delete it.',
      'If not, stop returning 410, then re-send the failed deliveries.',
    ],
  },
  rate_limited: {
    summary: 'Your server answers 429 Too Many Requests: it limits how fast we can deliver.',
    actions: [
      'Raise the rate limit for our requests.',
      'Deliveries are retried with backoff, so most will get through once the limit allows.',
    ],
  },
  payload_rejected: {
    summary: 'Your server rejects the content of the deliveries (4xx): it does not accept the event body as sent.',
    actions: [
      'Check your handler accepts the event types and fields you subscribed to.',
      'Check its request size limit.',
    ],
  },
  redirect: {
    summary: 'Your server answers with a redirect. For safety we never follow redirects, so the delivery fails.',
    actions: ['Update the endpoint URL to the final address (often https:// or a www. host).'],
  },
  blocked_internal: {
    summary: 'Your endpoint’s hostname now points to a private or internal address, which we never send to.',
    actions: ['Point the hostname at a public IP address.', 'Check the DNS records were not changed by mistake.'],
  },
  intermittent: {
    summary:
      'Deliveries to this endpoint sometimes succeed and sometimes fail: the server is unstable rather than down.',
    actions: [
      'Check your server logs for errors or restarts at the failure times.',
      'Check capacity: failures often come at busy moments.',
    ],
  },
  unknown: {
    summary: 'There is not enough reliable evidence to identify the webhook failure cause.',
    actions: [
      'Review the recent delivery attempts and receiver logs.',
      'Ask again after more delivery attempts are recorded.',
    ],
  },
};

export const adviceFor = (category: DiagnosisCategory): Diagnosis => {
  const { summary } = ADVICE[category];
  const actions = actionsFor(ACTIONS_BY_CATEGORY[category]);
  return { category, summary, actions };
};

const categoryOfStatus = (status: number | null): DiagnosisCategory => {
  if (status === 401 || status === 403) return 'auth_rejected';
  if (status === 404 || status === 405) return 'not_found';
  if (status === 410) return 'gone';
  if (status === 429) return 'rate_limited';
  return 'payload_rejected';
};

// The status code alone can mislead: a firewall answers 403 like an auth failure, and some frameworks
// answer 500 when they cannot parse the body. The receiver's (masked) response text tells them apart.
const FIREWALL_TEXT =
  /cloudflare|akamai|incapsula|imperva|sucuri|web application firewall|\bwaf\b|security service|you have been blocked|request blocked/i;
const BODY_PARSE_TEXT =
  /syntaxerror|unexpected token|json at position|invalid json|malformed json|could not parse|failed to parse|body-parser|unsupported media type/i;

const categoryOfResponseText = (facts: DiagnosisFacts): DiagnosisCategory | null => {
  const text = facts.recent_failures.map((failure) => failure.response ?? '').join(' ');
  if (FIREWALL_TEXT.test(text)) return 'firewall';
  if (BODY_PARSE_TEXT.test(text)) return 'payload_rejected';
  return null;
};

export const ruleDiagnosis = (facts: DiagnosisFacts): Diagnosis => {
  const { attempts, failures, successes, failure_groups: failureGroups } = facts;
  if (!attempts) return adviceFor('no_data');
  if (!failures) return adviceFor('healthy');
  if (!failureGroups.length) return adviceFor('unknown');
  if (successes / attempts >= 0.5) return adviceFor('intermittent');
  const [firstFailure] = failureGroups;
  if (!firstFailure) return adviceFor('unknown');
  const { error_class: errorClass, status_code: status } = firstFailure;
  if (errorClass === 'http_4xx' || errorClass === 'http_5xx') {
    const fromText = categoryOfResponseText(facts);
    if (fromText) return adviceFor(fromText);
  }
  switch (errorClass) {
    case 'conn_refused':
      return adviceFor('unreachable');
    case 'dns':
      return adviceFor('dns');
    case 'tls':
      return adviceFor('tls');
    case 'timeout':
      return adviceFor('timeout');
    case 'ssrf_blocked':
      return adviceFor('blocked_internal');
    case 'redirect':
      return adviceFor('redirect');
    case 'http_5xx':
      return adviceFor('server_error');
    default:
      return adviceFor(categoryOfStatus(status));
  }
};

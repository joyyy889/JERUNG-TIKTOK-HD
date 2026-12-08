import { reviewInput, reviewStore, validPackage, validService } from './store.mjs';

export function mountReviews(app, {pool, publicOrigin, authenticate = req => req.isAuthenticated?.() ? req.user : null}) {
  const origin = new URL(publicOrigin).origin;
  const store = reviewStore(pool);
  const privateResponse = (_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  };
  const sameOrigin = (req, res, next) => req.get('origin') === origin && req.is('application/json')
    ? next() : res.sendStatus(403);
  const account = async (req, res, next) => {
    const user = await authenticate(req);
    if (!user?.id || user.disabled) return res.sendStatus(401);
    req.reviewAccount = user;
    next();
  };
  const moderator = (req, res, next) => ['owner', 'admin'].includes(req.reviewAccount.role)
    ? next() : res.sendStatus(403);
  const parseOffset = value => value === undefined ? 0 : /^\d{1,9}$/.test(value) ? Number(value) : NaN;
  const token = req => req.get('authorization')?.match(/^Bearer ([A-Za-z0-9_-]{43})$/)?.[1];

  app.get('/api/:service/reviews', privateResponse, async (req, res) => {
    const {service} = req.params;
    const packageId = req.query.package;
    const rawRating = req.query.rating;
    const rating = rawRating === undefined ? undefined : Number(rawRating);
    const offset = parseOffset(req.query.offset);
    if (!validService(service) || (packageId !== undefined && !validPackage(service, packageId))
        || (rawRating !== undefined && (typeof rawRating !== 'string' || !/^[1-5]$/.test(rawRating)))
        || !Number.isInteger(offset)) return res.sendStatus(400);
    res.json(await store.list(service, {packageId, rating, offset}));
  });

  app.get('/api/ws/reviews/me', privateResponse, async (req, res) => {
    const details = await store.form('ws', token(req));
    res.status(details ? 200 : 403).json(details);
  });
  app.post('/api/ws/reviews/me', privateResponse, sameOrigin, async (req, res) => {
    const input = reviewInput(req.body);
    if (!input) return res.sendStatus(400);
    const saved = await store.submit('ws', token(req), input);
    res.sendStatus(saved ? 204 : 403);
  });
  app.get('/api/tt/reviews/me', privateResponse, account, async (req, res) => {
    const user = req.reviewAccount;
    const name = user.display_name !== user.email ? user.display_name : '';
    res.json(await store.form('tt', user.id, name && [...name].slice(0, 80).join('')));
  });
  app.post('/api/tt/reviews/me', privateResponse, sameOrigin, account, async (req, res) => {
    const input = reviewInput(req.body);
    if (!input) return res.sendStatus(400);
    const saved = await store.submit('tt', req.reviewAccount.id, input);
    res.sendStatus(saved ? 204 : 403);
  });

  app.get('/api/admin/reviews/:service', privateResponse, account, moderator, async (req, res) => {
    const {service} = req.params;
    const offset = parseOffset(req.query.offset);
    if (!validService(service) || !Number.isInteger(offset)) return res.sendStatus(400);
    res.json(await store.list(service, {offset, admin: true}));
  });
  app.post('/api/admin/reviews/:service/:id', privateResponse, sameOrigin, account, moderator, async (req, res) => {
    const {service, id} = req.params;
    if (!validService(service) || !/^[a-f0-9-]{36}$/.test(id)
        || typeof req.body?.hidden !== 'boolean') return res.sendStatus(400);
    const found = await store.moderate(service, id, req.body.hidden);
    res.sendStatus(found ? 204 : 404);
  });
  return store;
}

import express from 'express';
import {reviewStore as createReviewStore} from '../../reviews/store.mjs';

// Owner-only review moderation for the admin console.
//
// The reviews themselves are written by the WS and TT review flows. This only
// exposes the moderation list and the hide/unhide action to the owner.
export function mountAdminReviews(app, {pool, publicOrigin, authenticate}) {
  const reviews = createReviewStore(pool);
  const origin = new URL(publicOrigin).origin;
  const ownerOnly = (req, res, next) => authenticate(req)?.role === 'owner' ? next() : res.sendStatus(403);
  const sameOriginJson = (req, res, next) => req.get('origin') === origin && req.is('application/json')
    ? next() : res.sendStatus(403);

  app.get('/api/admin/reviews/:service', ownerOnly, async (req, res) => {
    const {service} = req.params;
    const offset = Number(req.query.offset ?? 0);
    if (!['ws', 'tt'].includes(service) || !Number.isSafeInteger(offset) || offset < 0) {
      return res.sendStatus(400);
    }
    res.json(await reviews.list(service, {offset, admin: true}));
  });

  app.post('/api/admin/reviews/:service/:id', ownerOnly, sameOriginJson, express.json({limit: '4kb'}), async (req, res) => {
    const {service, id} = req.params;
    if (!['ws', 'tt'].includes(service) || !/^[a-f0-9-]{36}$/.test(id) || typeof req.body?.hidden !== 'boolean') {
      return res.sendStatus(400);
    }
    const found = await reviews.moderate(service, id, req.body.hidden);
    res.sendStatus(found ? 204 : 404);
  });

  return reviews;
}

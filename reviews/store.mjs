import { createHash, randomBytes, randomUUID } from 'node:crypto';

export const packages = ['trial', 'weekly', 'monthly', 'lifetime'];
export const validService = service => service === 'ws' || service === 'tt';
export const validPackage = (service, value) =>
  validService(service) && packages.includes(value) && (service === 'ws' || value !== 'weekly');
export function normalizeLid(value) {
  const match = typeof value === 'string' && /^(\d+)(?::\d+)?@lid$/.exec(value);
  return match ? match[1] + '@lid' : null;
}
const profileText = value => typeof value === 'string' ? [...value.trim()].slice(0, 80).join('') : '';
const digest = token => createHash('sha256').update(token).digest();
const validToken = token => typeof token === 'string' && /^[A-Za-z0-9_-]{43}$/.test(token);
const publicFields = `r.id, r.display_name AS displayName, r.rating, r.comment,
  DATE_FORMAT(r.created_at, '%Y-%m-%dT%H:%i:%s.%fZ') AS createdAt, s.package_id AS packageId`;
const reviewJoin = 'FROM reviews r JOIN review_subjects s USING (service, subject_id)';

export function reviewInput(body) {
  const displayName = typeof body?.displayName === 'string' ? body.displayName.trim() : '';
  const comment = body?.comment ?? '';
  if (!displayName || [...displayName].length > 80 || typeof comment !== 'string'
      || [...comment].length > 300 || !Number.isInteger(body.rating)
      || body.rating < 1 || body.rating > 5) return null;
  return {displayName, rating: body.rating, comment: comment.trim()};
}

async function rows(db, query, params = []) {
  return (await db.execute(query, params))[0];
}

async function transaction(pool, operation) {
  const db = await pool.getConnection();
  try {
    await db.beginTransaction();
    const result = await operation(db);
    await db.commit();
    return result;
  } catch (error) {
    await db.rollback();
    throw error;
  } finally {
    db.release();
  }
}

// Only called in the same transaction as a valid, persisted WS review.
export async function enqueueTrialReviewReward(db, lid) {
  await rows(db, `INSERT INTO ws_review_rewards (lid, created_at) VALUES (?, UTC_TIMESTAMP(3))
    ON DUPLICATE KEY UPDATE lid=lid`, [lid]);
}

export function reviewStore(pool, {wsRewards = false, wsPackageDates = false} = {}) {
  async function syncSubject({service, subjectId, packageId, profileName, successful = false}) {
    const identity = service === 'ws' ? normalizeLid(subjectId) : subjectId;
    if (!identity || typeof identity !== 'string' || Buffer.byteLength(identity) > 191
        || !validPackage(service, packageId)) throw new TypeError('Invalid review subject');
    const name = profileText(profileName);
    await rows(pool, `INSERT INTO review_subjects (service, subject_id, package_id, profile_name, ws_has_success)
      VALUES (?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE package_id = VALUES(package_id),
      profile_name = COALESCE(NULLIF(VALUES(profile_name), ''), profile_name),
      ws_has_success = ws_has_success OR VALUES(ws_has_success)`,
    [service, identity, packageId, name, service === 'ws' && successful === true]);
  }

  async function recordWhatsAppSuccess(lid, profileName) {
    const identity = normalizeLid(lid);
    if (!identity) return false;
    const result = await rows(pool, `UPDATE review_subjects SET ws_has_success = TRUE,
      profile_name = COALESCE(NULLIF(?, ''), profile_name) WHERE service = 'ws' AND subject_id = ?`,
    [profileText(profileName), identity]);
    return result.affectedRows > 0;
  }

  async function subject(db, service, identity, lock = false) {
    const [user] = await rows(db, `SELECT package_id, profile_name, ws_has_success FROM review_subjects
      WHERE service = ? AND subject_id = ?${lock ? ' FOR UPDATE' : ''}`, [service, identity]);
    if (!user) return null;
    if (service === 'ws') return user.ws_has_success ? user : null;
    // TikTok eligibility is a successful video in the authoritative ledger.
    const [completed] = await rows(db, "SELECT 1 FROM tt_jobs WHERE customer_id = ? LIMIT 1", [identity]);
    return completed ? user : null;
  }

  async function issueWhatsAppToken(lid, profileName) {
    const identity = normalizeLid(lid);
    if (!identity) return null;
    return transaction(pool, async db => {
      if (!await subject(db, 'ws', identity, true)) return null;
      const name = profileText(profileName);
      if (name) await rows(db, "UPDATE review_subjects SET profile_name = ? WHERE service = 'ws' AND subject_id = ?", [name, identity]);
      const token = randomBytes(32).toString('base64url');
      await rows(db, `INSERT INTO review_tokens (service, subject_id, token_hash, expires_at)
        VALUES ('ws', ?, ?, UTC_TIMESTAMP(3) + INTERVAL 15 MINUTE)
        ON DUPLICATE KEY UPDATE token_hash = VALUES(token_hash), expires_at = VALUES(expires_at)`,
      [identity, digest(token)]);
      return token;
    });
  }

  async function tokenIdentity(db, token) {
    if (!validToken(token)) return null;
    const [row] = await rows(db, `SELECT subject_id FROM review_tokens WHERE service = 'ws'
      AND token_hash = ? AND expires_at > UTC_TIMESTAMP(3)`, [digest(token)]);
    return row?.subject_id.toString() || null;
  }

  async function form(service, credential, googleName) {
    const identity = service === 'ws' ? await tokenIdentity(pool, credential) : credential;
    if (!identity) return null;
    const profile = await subject(pool, service, identity);
    if (!profile) return null;
    const [review] = await rows(pool, `SELECT display_name AS displayName, rating, comment FROM reviews
      WHERE service = ? AND subject_id = ?`, [service, identity]);
    return {packageId: profile.package_id, displayName: review?.displayName || googleName || profile.profile_name,
      rating: review?.rating ?? null, comment: review?.comment ?? '', editing: Boolean(review)};
  }

  async function submit(service, credential, input) {
    const identity = service === 'ws' ? await tokenIdentity(pool, credential) : credential;
    if (!identity) return false;
    return transaction(pool, async db => {
      const profile = await subject(db, service, identity, true);
      if (!profile) return false;
      if (service === 'ws') {
        const consumed = await rows(db, `DELETE FROM review_tokens WHERE service = 'ws'
          AND subject_id = ? AND token_hash = ? AND expires_at > UTC_TIMESTAMP(3)`, [identity, digest(credential)]);
        if (!consumed.affectedRows) return false;
      }
      await rows(db, `INSERT INTO reviews
        (id, service, subject_id, display_name, rating, comment, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))
        ON DUPLICATE KEY UPDATE display_name = VALUES(display_name), rating = VALUES(rating),
          comment = VALUES(comment), updated_at = VALUES(updated_at)`,
      [randomUUID(), service, identity, input.displayName, input.rating, input.comment]);
      if (wsRewards && service === 'ws' && profile.package_id === 'trial') {
        await enqueueTrialReviewReward(db, identity);
      }
      return true;
    });
  }

  async function list(service, {packageId, rating, offset = 0, admin = false} = {}) {
    const publicOnly = 'r.service = ? AND r.hidden = FALSE';
    const filters = [admin ? 'r.service = ?' : publicOnly];
    const params = [service];
    if (packageId) { filters.push('s.package_id = ?'); params.push(packageId); }
    if (rating) { filters.push('r.rating = ?'); params.push(rating); }
    const dates=service==='ws'&&(typeof wsPackageDates==='function'?await wsPackageDates():wsPackageDates);
    const dateField=dates?", CASE WHEN u.package_id=s.package_id THEN u.upgraded_at ELSE NULL END AS packageUpgradedAt":"";
    const dateJoin=dates?" LEFT JOIN ws_review_package_upgrades u ON u.subject_id=s.subject_id AND s.service='ws'":"";
    return transaction(pool, async db => {
      const stats = admin ? null : (await rows(db, `SELECT COUNT(*) AS total, AVG(r.rating) AS average
        FROM reviews r WHERE ${publicOnly}`, [service]))[0];
      const records = await rows(db, `SELECT ${publicFields}${dateField}${admin ? ', r.hidden' : ''}
        ${reviewJoin}${dateJoin} WHERE ${filters.join(' AND ')} ORDER BY r.created_at DESC, r.id DESC LIMIT 6 OFFSET ?`,
      [...params, offset]);
      return {reviews: records.slice(0, 5), more: records.length > 5,
        ...(stats && {total: Number(stats.total), average: stats.average === null ? null : Number(stats.average)})};
    });
  }

  async function moderate(service, id, hidden) {
    return (await rows(pool, 'UPDATE reviews SET hidden = ? WHERE service = ? AND id = ?',
      [hidden, service, id])).affectedRows > 0;
  }

  return {syncSubject, recordWhatsAppSuccess, issueWhatsAppToken, form, submit, list, moderate};
}


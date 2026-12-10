import Client from '../modules/clients/client.model.js';
import { Counter } from '../modules/employees/employee.model.js';
import { nextCounterValue } from '../modules/employees/employee.repository.js';
import { VENTURE_CODES } from '../constants/index.js';

// Highest number already used under this prefix, compared as a number ("…-1000" is higher than "…-999").
const highestUsed = async (prefix) => {
  const [top] = await Client.aggregate([
    { $match: { clientId: { $regex: `^${prefix}\\d+$` } } },
    { $group: { _id: null, max: { $max: { $toInt: { $arrayElemAt: [{ $split: ['$clientId', '-'] }, -1] } } } } },
  ]);
  return top?.max || 0;
};

// RE-<venture code>-<year>-<number>. One counter per prefix, raised in a single atomic step, so two clients created
// at the same moment can't get the same number. A number can be skipped (a create that then fails), never repeated.
const generateClientId = async (brand) => {
  const ventureCode = VENTURE_CODES[brand];
  if (!ventureCode) {
    throw new Error(`Invalid brand: ${brand}. No venture code mapped.`);
  }

  const year = new Date().getFullYear().toString();
  const prefix = `RE-${ventureCode}-${year}-`;
  const key = `clientId:${prefix}`;

  // First use of a prefix that already has clients (made before the counter): start from their highest number.
  // $max never lowers the counter, so a second request racing through here is harmless; if its insert loses the race
  // (duplicate key), the winner has already seeded the same number.
  if (!(await Counter.exists({ key }))) {
    await Counter.updateOne({ key }, { $max: { value: await highestUsed(prefix) } }, { upsert: true })
      .catch((err) => { if (err.code !== 11000) throw err; });
  }

  const seq = await nextCounterValue(key);
  return `${prefix}${String(seq).padStart(3, '0')}`;
};

// Gives a number back when nothing kept it (the save failed, or the unused client was erased), so IDs stay
// gap-free. Only the latest number goes back: if a later one was handed out meanwhile, this changes nothing.
export const releaseClientId = async (clientId) => {
  if (!clientId) return;
  const cut = clientId.lastIndexOf('-') + 1;
  const value = Number(clientId.slice(cut));
  await Counter.updateOne({ key: `clientId:${clientId.slice(0, cut)}`, value }, { $inc: { value: -1 } });
};

export default generateClientId;

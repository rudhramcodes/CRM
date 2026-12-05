import { describe, expect, it } from 'vitest';
import { createUserSchema, updateUserSchema } from '../users.validation.js';

// H1: a salary the form couldn't read used to arrive as null and be coerced to 0, overwriting the real salary.
describe.each([['create', createUserSchema], ['update', updateUserSchema]])('%s user: monthly salary', (_, schema) => {
  const base = { name: 'Asha', email: 'asha@x.com', password: 'Secret123' };
  const salary = (monthlyGrossSalary) => schema.safeParse({ ...base, monthlyGrossSalary });

  it('refuses empty or garbled values instead of saving 0', () => {
    for (const bad of [null, '', NaN, '35000..', -1]) expect(salary(bad).success).toBe(false);
    expect(salary(null).error.issues[0]).toMatchObject({ path: ['monthlyGrossSalary'], message: 'Monthly gross salary must be a number' });
  });

  it('accepts a real number, 0, or no salary at all', () => {
    expect(salary(35000.5).data.monthlyGrossSalary).toBe(35000.5);
    expect(salary(0).data.monthlyGrossSalary).toBe(0);
    expect(schema.safeParse(base).data.monthlyGrossSalary).toBeUndefined();
  });
});

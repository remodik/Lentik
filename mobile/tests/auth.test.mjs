import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isValidPin, birthdayToISO, registrationBody } from '../src/api/authFields.ts';

test('принимает от четырёх до восьми цифр без обрезки', () => {
  for (let n = 0; n <= 10; n++) assert.equal(isValidPin('0'.repeat(n)), n >= 4 && n <= 8);
  for (const value of ['12a34', ' 1234', '1234 ']) assert.equal(isValidPin(value), false);
});

test('проверяет календарную дату без смещения часового пояса', () => {
  const today = new Date(2026, 11, 17);
  for (const value of ['', '31022024', '29022023','31121899', '18122026','2000-02-29']) {
    assert.equal(birthdayToISO(value, today), null);
  }
  assert.equal(birthdayToISO('01.01.1900', today), '1900-01-01');
  assert.equal(birthdayToISO('29022024', today), '2024-02-29');
  assert.equal(birthdayToISO('17.12.2026', today), '2026-12-17');
});

test('регистрация передаёт серверу дату рождения и сохраняет ведущие нули PIN', () => {
  assert.deepEqual(registrationBody('elena', 'Елена', '001234', '1960-05-03'), {
    username: 'elena', display_name: 'Елена', pin: '001234', birthday: '1960-05-03',
  });
});

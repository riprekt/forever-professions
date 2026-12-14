import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

test('Alchemy catalog retains the December 11 live consumables hotfix', () => {
  const { recipes } = JSON.parse(readFileSync(new URL('../dist/alchemy.json', import.meta.url), 'utf8'));
  const currentRecipe = id => recipes.find(recipe => recipe.id === id && !recipe.legacy);

  const mana = new Map(currentRecipe(17580).reagents.map(({ id, quantity }) => [id, quantity]));
  assert.equal(mana.get(13463), 2); // Dreamfoil
  assert.equal(mana.get(13467), 1); // Icecap

  const spellblasting = currentRecipe(1251734).reagents;
  assert.equal(spellblasting.some(({ id }) => id === 18256), false); // Imbued Vial
  assert.deepEqual(spellblasting.find(({ id }) => id === 8925),
    { id: 8925, name: 'Crystal Vial', quantity: 1, vendorBuy: 500 });
});

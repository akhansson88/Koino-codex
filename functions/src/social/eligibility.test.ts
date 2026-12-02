import assert from "node:assert/strict";
import test from "node:test";

import { canMessage, canRequestFriend } from "./eligibility";

test("friends can always message unless either side blocked", () => {
  assert.equal(canMessage({ blocked: false, friend: true, sharedCommunities: 0, messagePolicy: "community" }), true);
  assert.equal(canMessage({ blocked: false, friend: true, sharedCommunities: 0, messagePolicy: "friends" }), true);
  assert.equal(canMessage({ blocked: true, friend: true, sharedCommunities: 3, messagePolicy: "community" }), false);
});

test("a shared community alone permits a message, even with no friendship", () => {
  assert.equal(canMessage({ blocked: false, friend: false, sharedCommunities: 1, messagePolicy: "community" }), true);
  assert.equal(canMessage({ blocked: false, friend: false, sharedCommunities: 0, messagePolicy: "community" }), false);
});

test("friends-only privacy blocks non-friend co-members", () => {
  assert.equal(canMessage({ blocked: false, friend: false, sharedCommunities: 4, messagePolicy: "friends" }), false);
});

test("a friend request needs a shared community or discoverability", () => {
  assert.equal(canRequestFriend({ blocked: false, sharedCommunities: 1, discoverableByName: false, discoverableByNickname: false }), true);
  assert.equal(canRequestFriend({ blocked: false, sharedCommunities: 0, discoverableByName: true, discoverableByNickname: false }), true);
  assert.equal(canRequestFriend({ blocked: false, sharedCommunities: 0, discoverableByName: false, discoverableByNickname: false }), false);
  assert.equal(canRequestFriend({ blocked: true, sharedCommunities: 2, discoverableByName: true, discoverableByNickname: true }), false);
});

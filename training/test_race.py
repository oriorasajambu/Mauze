"""Checks that the Python copy of the mouse that races the clock plays like the app's. Run `pytest training`."""

import base64
import json
from pathlib import Path

import numpy as np
import pytest

import race_env as env
import scorer

FIXTURE = json.loads((Path(__file__).parent / "fixtures" / "race.json").read_text(encoding="utf-8"))


def recorded_policy():
    tensors = {t["name"]: np.array(t["values"], dtype=np.float32).reshape(t["shape"]) for t in FIXTURE["network"]}
    return scorer.to_policy([(tensors[f"net.{i}.weight"], tensors[f"net.{i}.bias"]) for i in (0, 2)])


@pytest.mark.parametrize("recorded", FIXTURE["games"], ids=lambda g: f"{g['width']}-{g['routes']}-{g['chooser']}")
def test_same_features_choices_and_times(recorded):
    maze = np.frombuffer(base64.b64decode(recorded["wallsBase64"]), dtype=np.uint8)
    policy = recorded_policy() if recorded["chooser"] == "network" else env.CLOSE_FIRST
    described = {d["choice"]: np.array(d["features"], dtype=np.float32) for d in recorded["described"]}
    s = env.new_scratch(len(maze), recorded["width"])
    places = np.empty(env.MOST_LOOKOUTS, dtype=np.int64)
    features = np.empty((env.MOST_LOOKOUTS, env.FEATURES), dtype=np.float32)
    table, game, clock = env.new_game(maze, recorded["width"], recorded["start"], recorded["exit"], s)

    choices = []
    while count := env.lookouts_worth_trying(table, game, s, places):
        choice = env.choose(table, game, s, places, count, *policy, features)
        if count > 1:
            if len(choices) in described:
                env.describe(table, game, s, places, count, features)
                np.testing.assert_allclose(features[:count], described[len(choices)], rtol=1e-6, atol=1e-7)
            choices.append(choice)
        env.explore(maze, table, game, clock, s, places[choice])
    assert choices == recorded["choices"]
    assert env.drive_back(table, game, clock, s) == pytest.approx(recorded["seconds"]["search"], abs=1e-9)

    played = env.play(maze, recorded["width"], recorded["start"], recorded["exit"], *policy)
    assert played == pytest.approx((recorded["seconds"]["search"], recorded["seconds"]["run"]), abs=1e-9)

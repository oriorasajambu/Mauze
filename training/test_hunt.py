"""Checks that the Python copy of the mouse that explores first plays like the app's. Run `pytest training`."""

import base64
import json
from pathlib import Path

import numpy as np
import pytest
import torch

import hunt
import hunt_env as env

FIXTURE = json.loads((Path(__file__).parent / "fixtures" / "hunt.json").read_text(encoding="utf-8"))


def recorded_layers():
    tensors = {t["name"]: np.array(t["values"], dtype=np.float32).reshape(t["shape"]) for t in FIXTURE["network"]}
    return [(tensors[f"net.{i}.weight"], tensors[f"net.{i}.bias"]) for i in (0, 2)]


@pytest.mark.parametrize("recorded", FIXTURE["games"], ids=lambda g: f"{g['width']}-{g['routes']}-{g['chooser']}")
def test_same_features_and_choices(recorded):
    maze = np.frombuffer(base64.b64decode(recorded["wallsBase64"]), dtype=np.uint8)
    policy = hunt.to_policy(recorded_layers())
    described = {d["choice"]: np.array(d["features"], dtype=np.float32) for d in recorded["described"]}
    scratch = env.new_scratch(len(maze))
    worth = np.empty(len(maze), dtype=np.int32)
    features = np.empty((len(maze), env.FEATURES), dtype=np.float32)
    table, game = env.new_game(maze, recorded["width"], recorded["start"], recorded["exit"], scratch)

    choices = []
    while count := env.openings_worth_trying(table, game, scratch, worth):
        choice = 0
        if count > 1:
            env.describe(table, game, scratch, worth, count, features)
            if len(choices) in described:
                np.testing.assert_allclose(features[:count], described[len(choices)], rtol=1e-6, atol=1e-7)
            if recorded["chooser"] == "network":
                choice = env.choose_by_score(features, count, *policy)
            else:
                choice = env.choose_by_flood_fill(table, game, scratch, worth, count)
            choices.append(choice)
        env.walk_through(maze, table, game, scratch, worth[choice])
    assert choices == recorded["choices"]

    legs = tuple(recorded["legSteps"][leg] for leg in ("explore", "return", "run"))
    chosen = policy if recorded["chooser"] == "network" else env.FLOOD_FILL
    assert env.play(maze, recorded["width"], recorded["start"], recorded["exit"], *chosen) == legs


def test_merged_network_scores_like_flood_fill_plus_the_network():
    torch.manual_seed(0)
    network = hunt.new_network((16, 8))
    torch.nn.init.normal_(network[-1].weight)
    features = torch.rand(50, env.FEATURES)
    expected = hunt.flood_fill_base(features) + network(features).squeeze(-1)
    weights, sizes = hunt.to_policy(hunt.merge(network))
    layers = np.empty((3, 17), dtype=np.float32)
    scores = [env.score(row, weights, sizes, layers) for row in features.numpy()]
    np.testing.assert_allclose(scores, expected.detach().numpy(), rtol=1e-5, atol=1e-5)


def test_saved_layers_come_back(tmp_path):
    layers = hunt.merge(hunt.new_network((4, 4)))
    hunt.save_layers(layers, tmp_path / "saved.safetensors")
    for saved, original in zip(hunt.load_layers(tmp_path / "saved.safetensors"), layers, strict=True):
        for one, other in zip(saved, original, strict=True):
            np.testing.assert_array_equal(one, other)

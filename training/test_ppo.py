"""The reward, the stuck penalty and the advantages, on mazes small enough to work out by hand."""

from pathlib import Path

import numpy as np
import pytest
import torch
from safetensors.torch import load_file

from mauze_env import WINDOW, obs_dim
from network import SymmetricPolicy
from ppo import DECISIONS, Critic, log_policy, play_round
from ppo_rollout import Mazes, advantages, stuck_penalty, survey
from rollout import SOLVED, play
from train import load_model, to_arrays, to_observations

AXION = Path(__file__).parent.parent / "public" / "models" / "mauze-ai-axion.safetensors"

# A 3x3 maze. The route is 0 1 2 along the top. A corridor of six cells, 4 5 8 7 6 3, hangs below cell 1, the
# only fork.
#
#   0 - 1 - 2
#       |
#   3   4 - 5
#   |       |
#   6 - 7 - 8
N, E, S, W = 1, 2, 4, 8
WALLS = np.array([15 & ~o for o in (E, W | E | S, W, S, N | E, W | S, N | E, W | E, N | W)], np.uint8)


def rigged_network(north, east, south, west, never_turn_back=False):
    """A network that scores the four moves as told. With `never_turn_back` it walks corridors to their end."""
    inputs = obs_dim(WINDOW)
    first, pass_on = np.zeros((inputs, 4), np.float32), np.eye(4, dtype=np.float32)
    if never_turn_back:
        for d in range(4):
            first[8 + d, d] = -400.0
    scores = np.array([north, east, south, west], np.float32) + 1000.0
    return first, scores, pass_on, np.zeros(4, np.float32), pass_on, np.zeros(4, np.float32)


def tiny_maze():
    mazes = Mazes(3, 1, "tiny")
    arrays = mazes.arrays
    arrays["walls"][0] = WALLS
    arrays["visits"][0, 0] = 1
    arrays["edge_seen"][:] = -1
    shortest = survey(WALLS, 3, 0, 2, arrays["to_exit"][0], arrays["branch"][0])
    arrays["mouse"][0] = (0, -1, 2, shortest, 0, 1)
    return mazes


def test_survey_measures_the_way_out_and_the_wrong_branch():
    mazes = tiny_maze()
    assert mazes.arrays["mouse"][0, 3] == 2
    assert mazes.arrays["to_exit"][0].tolist() == [2, 1, 0, 7, 2, 3, 6, 5, 4]
    assert mazes.arrays["branch"][0].tolist() == [0, 0, 0, 6, 6, 6, 6, 6, 6]


def test_a_straight_run_costs_nothing():
    *_, action, logp, reward, ended, endings = tiny_maze().play(rigged_network(0, 90, 0, 0), 1, 0)
    assert action[0, 0] == 1 and logp[0, 0] == pytest.approx(0)
    assert reward[0, 0] == 0 and ended[0, 0]
    assert endings[0] >= 1


def test_a_detour_costs_its_wasted_steps_as_a_share_of_the_route():
    # Down the corridor and back takes 12 steps, so 14 for a route of 2: 1 - 14 / 2 = -6.
    network = rigged_network(0, 40, 90, 0, never_turn_back=True)
    *_, action, _, reward, ended, _ = tiny_maze().play(network, 2, 0)
    assert action[0].tolist() == [2, 1]
    assert reward[0].tolist() == [-6.0, 0.0]
    assert ended[0].tolist() == [False, True]


def test_a_loop_pays_the_stuck_penalty():
    # South and north only: the mouse bounces between cells 1 and 4. Its fourth move north with nothing new
    # explored trips the loop guard, after four moves south. It saw 3 of the 9 cells.
    *_, action, _, reward, ended, endings = tiny_maze().play(rigged_network(80, 0, 90, 0), 4, 0)
    assert action[0].tolist() == [2, 2, 2, 2]
    assert reward[0].tolist() == [-1.0, -1.0, -1.0, -1.0 - 2 * 6 / 2]
    assert ended[0].tolist() == [False, False, False, True]
    assert endings[1] >= 1


def test_the_stuck_penalty_is_never_below_one():
    assert stuck_penalty(9, 4, 2) == 5.0
    assert stuck_penalty(100, 99, 50) == 1.0


def test_advantages_by_hand():
    rewards = np.array([[-1.0, 0.0, -2.0]], np.float32)
    values = np.array([[-2.0, -1.0, -1.5, -4.0]], np.float32)
    ended = np.array([[False, True, False]])
    # Last: -2 - 4 + 1.5 = -4.5. Middle ends its run: 0 + 1 = 1. First: -1 - 1 + 2 + 0.5 * 1 = 0.5.
    np.testing.assert_allclose(advantages(rewards, values, ended, 0.5), [[0.5, 1.0, -4.5]])


def test_with_full_trace_advantages_add_up_to_the_return():
    rng = np.random.default_rng(0)
    rewards, values = rng.normal(size=(3, 20)).astype(np.float32), rng.normal(size=(3, 21)).astype(np.float32)
    ended = np.zeros((3, 20), np.bool_)
    ended[:, -1] = True
    returns = rewards[:, ::-1].cumsum(axis=1)[:, ::-1]
    np.testing.assert_allclose(advantages(rewards, values, ended, 1.0), returns - values[:, :-1], atol=1e-5)


def test_pieces_carry_on_where_the_last_one_stopped():
    network = to_arrays(load_model(AXION))
    # Make sampling pointless, so that two short pieces and one long piece are the same run.
    sharp = (*network[:4], network[4] * 1000, network[5])
    long, short = Mazes(15, 4, "carry"), Mazes(15, 4, "carry")
    whole = long.play(sharp, 40, 0)
    parts = [short.play(sharp, 20, 0), short.play(sharp, 20, 1)]
    for column in (-5, -3, -2):  # moves, rewards, endings
        np.testing.assert_array_equal(whole[column], np.concatenate([part[column] for part in parts], axis=1))
    np.testing.assert_array_equal(whole[-1], parts[0][-1] + parts[1][-1])
    np.testing.assert_array_equal(long.arrays["mouse"], short.arrays["mouse"])


def test_a_corridor_cell_is_kept_for_each_decision():
    network = rigged_network(0, 40, 90, 0, never_turn_back=True)
    seen = set()
    for seed in range(60):
        _, _, open_moves, *_ = tiny_maze().play(network, 2, seed)
        assert open_moves[0, 1] == 0  # straight from the fork to the exit
        seen.add(int(open_moves[0, 0]))
    assert seen == {N | E, S | W, N | W, E | W}  # all kinds of corridor cell below the fork


def test_a_whole_run_is_rewarded_with_what_it_wasted():
    network = to_arrays(load_model(AXION))
    sharp = (*network[:4], network[4] * 1000, network[5])  # sampling then always takes the best move
    mazes = Mazes(15, 20, "whole")
    mazes.play(sharp, 0, 0)  # up to the first fork
    walls, mouse = mazes.arrays["walls"].copy(), mazes.arrays["mouse"].copy()
    on_route = mazes.arrays["branch"] == 0
    starts = np.argmax(on_route & (mazes.arrays["to_exit"] == mouse[:, [3]]), axis=1)
    straight = [mouse[m, 4] == mouse[m, 3] - mazes.arrays["to_exit"][m, mouse[m, 0]] for m in range(20)]
    steps, result = play(walls, 15, starts, mouse[:, 2], network)
    *_, reward, ended, _ = mazes.play(sharp, 120, 0)
    checked = 0
    for m in range(20):
        if straight[m] and result[m] == SOLVED and ended[m].any():
            total = reward[m, : np.argmax(ended[m]) + 1].sum()
            assert total == pytest.approx(1 - steps[m] / mouse[m, 3], abs=1e-4)
            checked += 1
    assert checked >= 5


def test_sampling_follows_the_policy():
    counts = np.zeros(4)
    for seed in range(400):
        *_, action, logp, _, _, _ = tiny_maze().play(rigged_network(0, 1, 0, 0), 1, seed)
        counts[action[0, 0]] += 1
        chosen = (np.e if action[0, 0] == 1 else 1.0) / (np.e + 2)
        assert np.exp(logp[0, 0]) == pytest.approx(chosen, abs=1e-3)
    assert counts[0] == 0  # a wall
    assert counts[1] / 400 == pytest.approx(np.e / (np.e + 2), abs=0.08)


def test_a_round_stores_what_the_network_saw():
    network = load_model(AXION)
    mazes = {"small": Mazes(15, 3, "round"), "medium": Mazes(31, 3, "round")}
    columns, endings = play_round(network, Critic(WINDOW), mazes, 0)
    assert {len(column) for column in columns} == {6 * DECISIONS}
    header, window, _, open_moves, action, logp, advantage, _, hall_header, hall_window, hall_moves = columns
    replayed = log_policy(network, to_observations(header, window), open_moves).gather(1, action[:, None])
    torch.testing.assert_close(replayed.squeeze(1), logp, atol=1e-3, rtol=0)
    for size in (0, 1):  # normalised for each size
        part = advantage[size * 3 * DECISIONS :][: 3 * DECISIONS]
        assert part.mean().item() == pytest.approx(0, abs=1e-5) and part.std().item() == pytest.approx(1, abs=0.01)
    seen = hall_moves.any(dim=1)
    assert seen.float().mean() > 0.5
    walls = to_observations(hall_header[seen], hall_window[seen])[:, :4] == 1
    assert torch.equal(walls, ~hall_moves[seen]) and (hall_moves[seen].sum(dim=1) == 2).all()
    assert endings["small"].sum() > 0


@pytest.mark.parametrize("features, window", [((6, 3), 7), ((4, 2), 11)])
def test_shared_weights_come_back_from_the_exported_ones(features, window):
    network = SymmetricPolicy(features, window)
    rebuilt = SymmetricPolicy.from_dense(network.dense())
    for name, tensor in network.state_dict().items():
        torch.testing.assert_close(rebuilt.state_dict()[name], tensor, rtol=0, atol=0)


def test_axion_comes_back_from_its_file():
    saved = load_file(AXION)
    rebuilt = load_model(AXION).dense()
    obs = torch.rand(64, obs_dim(WINDOW)).round()
    x, y = obs, obs
    for i, (weight, bias) in enumerate(rebuilt):
        x = x @ weight.T + bias
        y = y @ saved[f"layers.{2 * i}.weight"].T + saved[f"layers.{2 * i}.bias"]
        if i < 2:
            x, y = x.relu(), y.relu()
    torch.testing.assert_close(x, y, rtol=0, atol=0)

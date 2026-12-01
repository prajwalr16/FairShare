from __future__ import annotations

from dataclasses import dataclass
from decimal import Decimal
from fractions import Fraction

CENT = Decimal("0.01")
EPSILON = Decimal("0.005")


@dataclass(frozen=True)
class SplitInput:
    user_id: str
    value: Decimal


@dataclass(frozen=True)
class CalculatedSplit:
    user_id: str
    value: Decimal
    amount: Decimal


def q2(value: Decimal) -> Decimal:
    return value.quantize(CENT)


def to_cents(value: Decimal) -> int:
    return int(q2(value) * 100)


def _largest_remainder(
    total_cents: int,
    weights: list[int],
    bias_scores: dict[str, Fraction] | None = None,
    user_ids: list[str] | None = None,
    tie_from_end: bool = False,
) -> list[int]:
    """Allocate integer cents proportionally using exact integer remainders.

    Each remainder cent is distributed (+1 cent) across distinct participants so
    equal-weight entries differ by at most 1 paisa/cent per expense. When
    ``bias_scores`` is supplied, ties prefer participants with lower cumulative
    rounding surplus in the group so repeated expenses stay balanced.
    """
    if not weights or total_cents < 0 or sum(weights) <= 0:
        return [0] * len(weights)
    total_weight = sum(weights)
    products = [total_cents * weight for weight in weights]
    base = [prod // total_weight for prod in products]
    remainders = [prod % total_weight for prod in products]
    remaining = total_cents - sum(base)

    def _rank_key(index: int):
        bias = (
            bias_scores.get(user_ids[index], Fraction(0))
            if (bias_scores is not None and user_ids is not None)
            else Fraction(0)
        )
        fallback_order = -index if tie_from_end else index
        return (-remainders[index], bias, fallback_order)

    eligible = [i for i, weight in enumerate(weights) if weight > 0]
    order = sorted(eligible, key=_rank_key)
    for index in order[:remaining]:
        base[index] += 1
    return base


def accumulate_rounding_surplus(
    surpluses: dict[str, Fraction],
    total_cents: int,
    split_cents_by_user: list[tuple[str, int]],
) -> None:
    """Update cumulative exact rational rounding surplus for an Equal expense."""
    count = len(split_cents_by_user)
    if count <= 0 or total_cents <= 0:
        return
    exact_share = Fraction(total_cents, count)
    for uid, actual_cents in split_cents_by_user:
        surpluses[uid] = surpluses.get(uid, Fraction(0)) + (Fraction(actual_cents) - exact_share)


def normalize_inputs(inputs: list[SplitInput]) -> list[SplitInput]:
    unique: list[SplitInput] = []
    seen: set[str] = set()
    for item in inputs:
        if item.user_id and item.user_id not in seen:
            unique.append(item)
            seen.add(item.user_id)
    return unique


def calculate_splits(
    split_type: str,
    amount: Decimal,
    inputs: list[SplitInput],
    bias_scores: dict[str, Fraction] | None = None,
) -> list[CalculatedSplit]:
    normalized = split_type.strip().capitalize()
    unique = normalize_inputs(inputs)
    total_cents = to_cents(amount)
    user_ids = [item.user_id for item in unique]

    if normalized == "Equal":
        weights = [1] * len(unique)
        cents = _largest_remainder(
            total_cents,
            weights,
            bias_scores=bias_scores,
            user_ids=user_ids,
            tie_from_end=(bias_scores is None),
        )
    elif normalized == "Exact":
        cents = [to_cents(max(item.value, Decimal("0"))) for item in unique]
    elif normalized == "Percentage":
        weights = [int((max(item.value, Decimal("0")) * 100).to_integral_value()) for item in unique]
        cents = _largest_remainder(
            total_cents,
            weights,
            bias_scores=bias_scores,
            user_ids=user_ids,
        )
    elif normalized == "Shares":
        weights = [int(max(item.value, Decimal("0")).to_integral_value()) for item in unique]
        cents = _largest_remainder(
            total_cents,
            weights,
            bias_scores=bias_scores,
            user_ids=user_ids,
        )
    else:
        raise ValueError("Unsupported split type.")

    return [CalculatedSplit(item.user_id, item.value, Decimal(cents[i]) / Decimal(100)) for i, item in enumerate(unique)]


def validate_split(split_type: str, amount: Decimal, inputs: list[SplitInput]) -> str | None:
    normalized = split_type.strip().capitalize()
    amount = q2(amount)
    if amount <= 0:
        return "Expense amount must be greater than 0."
    if not inputs:
        return "At least one split participant is required."
    if len({item.user_id for item in inputs}) != len(inputs):
        return "Each participant can appear only once in a split."
    if normalized not in {"Equal", "Exact", "Percentage", "Shares"}:
        return "Unsupported split type."
    for item in inputs:
        if item.value < 0:
            return "Split values cannot be negative."
    if normalized == "Exact":
        if any(item.value != q2(item.value) for item in inputs):
            return "Exact amounts support up to 2 decimal places."
        if sum((q2(item.value) for item in inputs), Decimal("0")) != amount:
            return "Exact amounts must add up to the expense total."
    elif normalized == "Percentage":
        if any(item.value > 100 or item.value != q2(item.value) for item in inputs):
            return "Percentages must be between 0 and 100 with up to 2 decimal places."
        if sum((q2(item.value) for item in inputs), Decimal("0")) != Decimal("100.00"):
            return "Percentages must add up to exactly 100%."
    elif normalized == "Shares":
        if any(item.value <= 0 or item.value != item.value.to_integral_value() for item in inputs):
            return "Shares must be whole numbers greater than 0."
    return None

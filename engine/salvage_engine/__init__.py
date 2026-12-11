"""Salvage value recovery engine.

Pure decision logic: no I/O and no web or ML imports. The API and the simulator
both call these functions, so the numbers on screen are the numbers the
simulation used.
"""

from .config import (
    SUPPORTED_SCHEMA_VERSION,
    Assumptions,
    Compost,
    Costs,
    Gates,
    PriceRecord,
    Retail,
    SellThrough,
    StageDynamics,
    parse_assumptions,
    parse_buyers,
    parse_prices,
)
from .models import (
    STAGES,
    Batch,
    Breakeven,
    Buyer,
    ConfigError,
    Context,
    CostOfWaiting,
    Option,
    Recommendation,
    StageBelief,
    Strategy,
    WaitPoint,
)
from .recommend import breakeven, cost_of_waiting, evaluate, recommend, value_lost_if_wait
from .sellthrough import daily_rate, expected_price_factor, expected_rate
from .stages import advance, current_belief, transition_matrix
from .strategies import (
    buyer_by_type,
    compost_value,
    feed_value,
    processor_value,
    retail_options,
    retail_value,
)

__version__ = "0.1.0"

__all__ = [
    "STAGES",
    "SUPPORTED_SCHEMA_VERSION",
    "Assumptions",
    "Batch",
    "Breakeven",
    "Buyer",
    "Compost",
    "ConfigError",
    "Context",
    "CostOfWaiting",
    "Costs",
    "Gates",
    "Option",
    "PriceRecord",
    "Recommendation",
    "Retail",
    "SellThrough",
    "StageBelief",
    "StageDynamics",
    "Strategy",
    "WaitPoint",
    "__version__",
    "advance",
    "breakeven",
    "buyer_by_type",
    "compost_value",
    "cost_of_waiting",
    "current_belief",
    "daily_rate",
    "evaluate",
    "expected_price_factor",
    "expected_rate",
    "feed_value",
    "parse_assumptions",
    "parse_buyers",
    "parse_prices",
    "processor_value",
    "recommend",
    "retail_options",
    "retail_value",
    "transition_matrix",
    "value_lost_if_wait",
]

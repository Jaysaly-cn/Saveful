"""Built-in collections every user starts with. The classifier files each video into one of these,
unless it fits a collection the user made themselves. Nothing fits -> "Other"."""

OTHER = "Other"

DEFAULT_COLLECTIONS: list[tuple[str, str]] = [
    ("Recipes", "Cooking and baking: dishes, ingredients, steps, kitchen tips"),
    ("Food & Drinks", "Restaurants, cafes, bars, street food, snacks and drinks to try"),
    ("Travel", "Destinations, itineraries, hotels, sights and travel tips"),
    ("Fitness", "Workouts, exercises, training plans, sports technique"),
    ("Health & Wellness", "Nutrition, sleep, mental health, self-care, health explainers"),
    ("Beauty & Skincare", "Makeup, skincare, hair, nails and routines"),
    ("Fashion & Style", "Outfits, clothing, shoes, accessories and styling ideas"),
    ("Home & DIY", "Decor, organizing, cleaning, gardening, crafts and repairs"),
    ("Tech & Gadgets", "Phones, apps, computers, gadgets, software and AI tips"),
    ("Shopping Finds", "Products worth buying, deals, reviews and hauls"),
    ("Movies & TV", "Films, series, anime, trailers and what to watch"),
    ("Music", "Songs, artists, playlists, covers and music recommendations"),
    ("Books", "Book recommendations and reviews"),
    ("Learning", "Tutorials, explainers, languages, science, history and how-to"),
    ("Money & Career", "Personal finance, business, work and career advice"),
    ("Parenting & Family", "Kids, parenting tips, family activities and relationships"),
    ("Pets & Animals", "Pets, pet care, wildlife and animal videos"),
    ("Art & Design", "Drawing, painting, photography, design and creative techniques"),
    ("Funny & Entertainment", "Comedy, memes, challenges and fun clips"),
    (OTHER, "Anything that fits none of the other collections"),
]

# mock mode: analysis type -> built-in collection
TYPE_DEFAULT = {"recipe": "Recipes", "place": "Food & Drinks", "workout": "Fitness",
                "product": "Shopping Finds", "media": "Movies & TV", "knowledge": "Learning", "other": OTHER}

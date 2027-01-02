import mongoose, { Document, Schema } from 'mongoose';

// Una comida que el usuario ha apuntado: que alimento, cuantos gramos y que dia.
// Las horas del dia en las que se puede apuntar una comida
export const MEAL_TIMES = ['desayuno', 'comida', 'cena', 'snack'] as const;
export type MealTime = (typeof MEAL_TIMES)[number];

export interface IMeal {
    user: mongoose.Types.ObjectId;

    food?: mongoose.Types.ObjectId | null;
    foodName?: string;
    caloriesPer100g?: number;
    source?: string;

    grams: number;

    // Dia en el que lo comio (AAAA-MM-DD). Lo manda la app con su fecha local, asi una cena
    // a las 23:30 cuenta para ese dia aunque en UTC ya sea el siguiente.
    date: string;

    // Si es desayuno, comida, cena o snack
    mealTime: MealTime;

    // Calorias ya calculadas al apuntarlo (kcal por 100 g x gramos / 100). Se guardan: si luego
    // se cambia el alimento del catalogo, lo que Marta apunto no cambia.
    calories: number;

    // Gramos de proteina, hidratos y grasa de lo apuntado, calculados igual. Faltan cuando el alimento
    // no los tiene (catalogo antiguo): las comidas de antes se leen sin ellos y no se les inventa un 0.
    protein?: number;
    carbs?: number;
    fat?: number;
}

export interface IMealModel extends IMeal, Document {}

const MealSchema: Schema = new Schema(
    {
        user: { type: Schema.Types.ObjectId, ref: 'User', required: true },

        food: { type: Schema.Types.ObjectId, ref: 'Food', default: null },
        foodName: { type: String, trim: true, required: function (this: IMeal) { return !this.food; } },
        caloriesPer100g: { type: Number, min: 0, max: 1000 },
        source: { type: String, trim: true },

        grams: { type: Number, required: true, min: 1 },

        date: { type: String, required: true },

        // Las comidas antiguas, apuntadas antes de este campo, cuentan como snack
        mealTime: { type: String, enum: MEAL_TIMES, default: 'snack' },

        calories: { type: Number, required: true, min: 0 },

        // Gramos del dia en esa comida. Una comida entera no llega a 5000, como los gramos del alimento
        protein: { type: Number, min: 0, max: 5000 },
        carbs: { type: Number, min: 0, max: 5000 },
        fat: { type: Number, min: 0, max: 5000 }
    },
    { timestamps: true, versionKey: false }
);

// Las comidas se piden siempre por usuario y dia
MealSchema.index({ user: 1, date: 1 });

export default mongoose.model<IMealModel>('Meal', MealSchema);

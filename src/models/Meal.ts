import mongoose, { Document, Schema } from 'mongoose';

// Una comida que el usuario ha apuntado: que alimento, cuantos gramos y que dia.
export interface IMeal {
    user: mongoose.Types.ObjectId;

    food: mongoose.Types.ObjectId;

    grams: number;

    // Dia en el que lo comio (AAAA-MM-DD). Lo manda la app con su fecha local, asi una cena
    // a las 23:30 cuenta para ese dia aunque en UTC ya sea el siguiente.
    date: string;

    // Calorias ya calculadas al apuntarlo (kcal por 100 g x gramos / 100). Se guardan: si luego
    // se cambia el alimento del catalogo, lo que Marta apunto no cambia.
    calories: number;
}

export interface IMealModel extends IMeal, Document {}

const MealSchema: Schema = new Schema(
    {
        user: { type: Schema.Types.ObjectId, ref: 'User', required: true },

        food: { type: Schema.Types.ObjectId, ref: 'Food', required: true },

        grams: { type: Number, required: true, min: 1 },

        date: { type: String, required: true },

        calories: { type: Number, required: true, min: 0 }
    },
    { timestamps: true, versionKey: false }
);

// Las comidas se piden siempre por usuario y dia
MealSchema.index({ user: 1, date: 1 });

export default mongoose.model<IMealModel>('Meal', MealSchema);

import mongoose, { Document, Schema } from 'mongoose';

export interface IGroup {

    name: string;

    date?: Date;

    workout?: mongoose.Types.ObjectId;

    owner: mongoose.Types.ObjectId;

    members: mongoose.Types.ObjectId[];

    invited: mongoose.Types.ObjectId[];

}

export interface IGroupModel extends IGroup, Document {}

const GroupSchema: Schema = new Schema(

    {

        name: { type: String, required: true, trim: true },

        date: { type: Date },

        workout: { type: Schema.Types.ObjectId, ref: 'Workout' },

        owner: { type: Schema.Types.ObjectId, ref: 'User', required: true },

        members: [{ type: Schema.Types.ObjectId, ref: 'User' }],

        invited: [{ type: Schema.Types.ObjectId, ref: 'User' }]

    },

    {
        timestamps: true,

        versionKey: false
    }

);

// los grupos se buscan por sus miembro ypor los invitados
GroupSchema.index({ members: 1 });
GroupSchema.index({ invited: 1 });

export default mongoose.model<IGroupModel>('Group', GroupSchema);
